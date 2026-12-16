// Read-through cache with namespace versioning.
//
// Invalidation: each namespace ("hackathons", "catalog", "profile:<id>") has
// a version counter. Keys embed the current version, so bumping it makes
// every older entry unreachable at once -- no key scans, works the same in
// Redis and memory, and the orphans simply expire by TTL.
//
// Only public or per-user data keyed by that user goes in here; nothing whose
// visibility depends on the viewer is cached under a shared key.

import { kv } from "@/lib/server/kv";
import { logger } from "@/lib/server/logger";

const VERSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const inflight = new Map<string, Promise<unknown>>();

async function version(ns: string): Promise<string> {
  return (await kv().get(`v:${ns}`)) ?? "0";
}

export async function invalidate(ns: string): Promise<void> {
  try {
    await kv().incr(`v:${ns}`, VERSION_TTL_MS);
  } catch (err) {
    logger.warn("cache invalidate failed", { ns, err });
  }
}

/**
 * Returns the cached value for (ns, key) or loads, stores and returns it.
 * Concurrent misses for the same key in one process share one load
 * (single-flight), so a cold cache doesn't stampede the database.
 * Cache errors degrade to calling the loader directly.
 */
export async function cached<T>(ns: string, key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  let fullKey: string;
  try {
    fullKey = `c:${ns}:${await version(ns)}:${key}`;
    const hit = await kv().get(fullKey);
    if (hit !== null) return JSON.parse(hit, reviveDates) as T;
  } catch (err) {
    logger.warn("cache read failed", { ns, err });
    return load();
  }

  const pending = inflight.get(fullKey) as Promise<T> | undefined;
  if (pending) return pending;
  const p = (async () => {
    try {
      const value = await load();
      try {
        await kv().set(fullKey, JSON.stringify(value), ttlMs);
      } catch (err) {
        logger.warn("cache write failed", { ns, err });
      }
      return value;
    } finally {
      inflight.delete(fullKey);
    }
  })();
  inflight.set(fullKey, p);
  return p;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** JSON has no Date type; restore ISO timestamps so cached rows keep their shape. */
function reviveDates(_key: string, value: unknown): unknown {
  return typeof value === "string" && ISO_DATE.test(value) ? new Date(value) : value;
}
