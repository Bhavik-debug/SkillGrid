import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { PermanentJobError } from "@/lib/jobs/core";
import { claim, complete, enqueue, fail, queueStats, reapStale, retryDead } from "@/lib/jobs/queue";
import { schedulePeriodic } from "@/lib/jobs/scheduler";
import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";
import { resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("job queue", () => {
  it("coalesces PENDING jobs with the same dedupe key, but not once one is running", async () => {
    expect(await enqueue(prisma, "t", { n: 1 }, { dedupeKey: "k" })).toBe(true);
    expect(await enqueue(prisma, "t", { n: 2 }, { dedupeKey: "k" })).toBe(false);
    const [job] = await claim("w1", 10);
    expect(job.payload).toEqual({ n: 1 });
    // Running: a change made now must not be lost, so a new PENDING job is allowed.
    expect(await enqueue(prisma, "t", { n: 3 }, { dedupeKey: "k" })).toBe(true);
    expect(await prisma.job.count()).toBe(2);
  });

  it("enqueues atomically with the caller's transaction", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueue(tx, "t", {});
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await prisma.job.count()).toBe(0);
  });

  it("never hands the same job to two concurrent workers (SKIP LOCKED)", async () => {
    for (let i = 0; i < 40; i++) await enqueue(prisma, "t", { i });
    const batches = await Promise.all(Array.from({ length: 8 }, (_, w) => claim(`w${w}`, 10)));
    const ids = batches.flat().map((j) => j.id);
    expect(ids).toHaveLength(40);
    expect(new Set(ids).size).toBe(40);
  });

  it("does not claim jobs scheduled in the future", async () => {
    await enqueue(prisma, "t", {}, { runAt: new Date(Date.now() + 60_000) });
    expect(await claim("w", 10)).toEqual([]);
  });

  it("retries with backoff, then dead-letters after maxAttempts; admin retry requeues", async () => {
    await enqueue(prisma, "t", {}, { maxAttempts: 2 });
    let [job] = await claim("w", 1);
    expect(await fail(job, "w", new Error("boom"))).toBe("retry");
    let row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row.status).toBe("PENDING");
    expect(row.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(row.lastError).toBe("Error: boom");

    await prisma.job.update({ where: { id: job.id }, data: { runAt: new Date(0) } });
    [job] = await claim("w", 1);
    expect(job.attempts).toBe(2);
    expect(await fail(job, "w", new Error("boom again"))).toBe("dead");
    row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row.status).toBe("DEAD");

    expect(await retryDead(job.id)).toBe(true);
    row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(row).toMatchObject({ status: "PENDING", attempts: 0 });
    expect(await retryDead(job.id)).toBe(false);
  });

  it("dead-letters permanent errors immediately", async () => {
    await enqueue(prisma, "t", {}, { maxAttempts: 5 });
    const [job] = await claim("w", 1);
    expect(await fail(job, "w", new PermanentJobError("bad payload"), { permanent: true })).toBe("dead");
  });

  it("ignores completion from a worker that no longer holds the lock", async () => {
    await enqueue(prisma, "t", {});
    const [job] = await claim("w1", 1);
    await complete(job.id, "someone-else");
    expect((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("RUNNING");
  });

  it("requeues jobs whose worker died, and cancels them if superseded", async () => {
    await enqueue(prisma, "t", {}, { dedupeKey: "a" });
    await enqueue(prisma, "t", {}, { dedupeKey: "b" });
    const jobs = await claim("dead-worker", 2);
    await prisma.job.updateMany({ data: { lockedAt: new Date(Date.now() - 10 * 60_000) } });
    await enqueue(prisma, "t", {}, { dedupeKey: "b" }); // newer pending duplicate of b
    expect(await reapStale()).toBe(2);
    const byKey = Object.fromEntries(
      (await prisma.job.findMany({ where: { id: { in: jobs.map((j) => j.id) } } })).map((j) => [j.dedupeKey, j.status]),
    );
    expect(byKey).toEqual({ a: "PENDING", b: "CANCELLED" });
  });

  it("drain() runs handlers, records outcomes and treats unknown types as permanent failures", async () => {
    const seen: unknown[] = [];
    await enqueue(prisma, "ok", { x: 1 });
    await enqueue(prisma, "flaky", {}, { maxAttempts: 3 });
    await enqueue(prisma, "nope", {});
    const result = await drain({
      handlers: {
        ok: async (p) => void seen.push(p),
        flaky: async () => {
          throw new Error("temporary");
        },
      },
    });
    expect(seen).toEqual([{ x: 1 }]);
    expect(result).toMatchObject({ claimed: 3, succeeded: 1, retried: 1, dead: 1 });
    expect(await queueStats()).toMatchObject({ SUCCEEDED: 1, PENDING: 1, DEAD: 1 });
  });

  it("schedules each periodic job once per time bucket, even if called repeatedly", async () => {
    const now = new Date();
    const first = await schedulePeriodic(now);
    expect(first.length).toBeGreaterThan(0);
    expect(await schedulePeriodic(now)).toEqual([]);
    // Even after the bucket's job has run.
    await prisma.job.updateMany({ data: { status: "SUCCEEDED" } });
    expect(await schedulePeriodic(now)).toEqual([]);
  });
});
