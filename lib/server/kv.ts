// Key-value store behind caching and rate limiting.
//
// With REDIS_URL set, every app instance shares one Redis, so rate limits
// and cache invalidations hold across serverless instances and the worker.
// Without it (local dev, unit tests) an in-process store is used instead:
// correct for a single instance, which is all those environments run.
//
// Redis is an optimisation, never a dependency for correctness: callers in
// cache.ts / rate-limit.ts treat a Redis error as a miss / an allow and log it.

import type Redis from "ioredis";

import { logger } from "@/lib/server/logger";

export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Atomically increments a counter, setting its expiry only when it is created. Returns the new value and its remaining TTL. */
  incr(key: string, ttlMs: number): Promise<{ value: number; ttlMs: number }>;
  ping(): Promise<boolean>;
}

export class MemoryKV implements KV {
  private store = new Map<string, { value: string; expiresAt: number }>();
  constructor(private readonly maxEntries = 5000, private readonly now: () => number = Date.now) {}

  private live(key: string) {
    const e = this.store.get(key);
    if (!e) return null;
    if (e.expiresAt <= this.now()) {
      this.store.delete(key);
      return null;
    }
    return e;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlMs: number) {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      // Evict the oldest insertion (Map keeps insertion order): a cheap LRU-ish bound.
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.delete(key);
    this.store.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  async del(key: string) {
    this.store.delete(key);
  }

  async incr(key: string, ttlMs: number) {
    const e = this.live(key);
    if (!e) {
      await this.set(key, "1", ttlMs);
      return { value: 1, ttlMs };
    }
    const value = Number(e.value) + 1;
    e.value = String(value);
    return { value, ttlMs: e.expiresAt - this.now() };
  }

  async ping() {
    return true;
  }
}

class RedisKV implements KV {
  constructor(private readonly redis: Redis) {}
  async get(key: string) {
    return this.redis.get(key);
  }
  async set(key: string, value: string, ttlMs: number) {
    await this.redis.set(key, value, "PX", ttlMs);
  }
  async del(key: string) {
    await this.redis.del(key);
  }
  async incr(key: string, ttlMs: number) {
    // INCR + PEXPIRE NX in one MULTI: the window starts at the first hit and
    // later hits never extend it.
    const res = await this.redis.multi().incr(key).pexpire(key, ttlMs, "NX").pttl(key).exec();
    if (!res) throw new Error("Redis transaction aborted");
    const value = Number(res[0][1]);
    const ttl = Number(res[2][1]);
    return { value, ttlMs: ttl > 0 ? ttl : ttlMs };
  }
  async ping() {
    return (await this.redis.ping()) === "PONG";
  }
}

const holder = globalThis as unknown as { __sgKV?: KV };

/** The process-wide store. Redis when REDIS_URL is set, memory otherwise. */
export function kv(): KV {
  if (holder.__sgKV) return holder.__sgKV;
  const url = process.env.REDIS_URL;
  if (!url) {
    holder.__sgKV = new MemoryKV();
    return holder.__sgKV;
  }
  // Loaded lazily so builds and tests without Redis never touch the driver.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const IORedis = require("ioredis") as typeof import("ioredis").default;
  // The offline queue lets commands issued while the connection is still
  // opening wait for it; commandTimeout bounds that wait so a Redis outage
  // costs callers at most ~0.5s before they fall back (cache miss / allow).
  const client = new IORedis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: true,
    commandTimeout: 500,
    connectTimeout: 2000,
  });
  client.on("error", (err) => logger.warn("redis error", { err }));
  holder.__sgKV = new RedisKV(client);
  return holder.__sgKV;
}

/** Test hook: replace the store (e.g. a MemoryKV with a fake clock). */
export function setKV(store: KV | undefined): void {
  holder.__sgKV = store;
}
