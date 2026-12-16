import { afterEach, describe, expect, it, vi } from "vitest";

import { cached, invalidate } from "@/lib/server/cache";
import { AppError } from "@/lib/server/errors";
import { MemoryKV, setKV, type KV } from "@/lib/server/kv";
import { checkRateLimit, enforceRateLimit } from "@/lib/server/rate-limit";

afterEach(() => setKV(undefined));

function clock(start = 1_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("MemoryKV", () => {
  it("expires keys and starts a fresh counter window after the TTL", async () => {
    const c = clock();
    const store = new MemoryKV(100, c.now);
    await store.set("k", "v", 50);
    expect(await store.get("k")).toBe("v");
    c.advance(50);
    expect(await store.get("k")).toBeNull();
    expect((await store.incr("n", 100)).value).toBe(1);
    expect((await store.incr("n", 100)).value).toBe(2);
    c.advance(100);
    expect((await store.incr("n", 100)).value).toBe(1);
  });

  it("evicts the oldest entry when full", async () => {
    const store = new MemoryKV(2);
    await store.set("a", "1", 1000);
    await store.set("b", "2", 1000);
    await store.set("c", "3", 1000);
    expect(await store.get("a")).toBeNull();
    expect(await store.get("c")).toBe("3");
  });
});

describe("rate limiting", () => {
  it("allows up to the limit per window, then 429s with Retry-After", async () => {
    const c = clock();
    setKV(new MemoryKV(100, c.now));
    const rule = { name: "t", limit: 2, windowMs: 1000 };
    expect((await checkRateLimit(rule, "u1")).allowed).toBe(true);
    expect((await checkRateLimit(rule, "u1")).remaining).toBe(0);
    await expect(enforceRateLimit(rule, "u1")).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
    try {
      await enforceRateLimit(rule, "u1");
    } catch (err) {
      expect((err as AppError).headers?.["Retry-After"]).toBe("1");
    }
    expect((await checkRateLimit(rule, "u2")).allowed).toBe(true);
    c.advance(1000);
    expect((await checkRateLimit(rule, "u1")).allowed).toBe(true);
  });

  it("fails open when the store is down", async () => {
    const broken: KV = {
      get: async () => { throw new Error("down"); },
      set: async () => { throw new Error("down"); },
      del: async () => { throw new Error("down"); },
      incr: async () => { throw new Error("down"); },
      ping: async () => false,
    };
    setKV(broken);
    expect((await checkRateLimit({ name: "t", limit: 1, windowMs: 1000 }, "u")).allowed).toBe(true);
  });
});

describe("cached()", () => {
  it("serves hits, single-flights concurrent misses, and revives dates", async () => {
    setKV(new MemoryKV());
    const load = vi.fn(async () => ({ at: new Date("2026-01-01T00:00:00.000Z"), n: 1 }));
    const [a, b] = await Promise.all([cached("ns", "k", 1000, load), cached("ns", "k", 1000, load)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    const hit = await cached("ns", "k", 1000, load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(hit.at).toBeInstanceOf(Date);
  });

  it("invalidate() makes every older entry in the namespace unreachable", async () => {
    setKV(new MemoryKV());
    let n = 0;
    const load = async () => ++n;
    expect(await cached("hackathons", "page1", 10_000, load)).toBe(1);
    expect(await cached("hackathons", "page1", 10_000, load)).toBe(1);
    await invalidate("hackathons");
    expect(await cached("hackathons", "page1", 10_000, load)).toBe(2);
    expect(await cached("other", "page1", 10_000, load)).toBe(3);
  });

  it("falls back to the loader when the cache is down", async () => {
    setKV({
      get: async () => { throw new Error("down"); },
      set: async () => undefined,
      del: async () => undefined,
      incr: async () => ({ value: 1, ttlMs: 1 }),
      ping: async () => false,
    });
    expect(await cached("ns", "k", 1000, async () => 42)).toBe(42);
  });
});
