// Postgres-backed job queue.
//
// Why not BullMQ/Redis: jobs here are created by database state changes
// (an invite was sent, evidence changed). Enqueuing into the same database,
// inside the same transaction, makes "state changed" and "job exists" commit
// or roll back together -- the transactional outbox pattern -- with no
// dual-write window where Redis has a job for a change that rolled back, or
// the change committed and the enqueue was lost. Volume is low (tens of jobs
// per user action at most), well within what SKIP LOCKED queues handle, and
// it keeps the deployable footprint to one datastore. Redis remains in use
// for caching and rate limiting, where it is the right tool.

import { randomUUID } from "node:crypto";

import { Prisma, type PrismaClient } from "@prisma/client";

import { LOCK_TIMEOUT_MS, MAX_DELAY_MS, formatJobError, retryDelayMs, shouldRetry } from "@/lib/jobs/core";
import { prisma } from "@/lib/prisma";
import { currentContext } from "@/lib/server/request-context";

export type Db = PrismaClient | Prisma.TransactionClient;

export type EnqueueOptions = {
  /** At most one PENDING job per key: a second enqueue is a no-op until the first starts. */
  dedupeKey?: string;
  runAt?: Date;
  maxAttempts?: number;
};

export type ClaimedJob = { id: string; type: string; payload: unknown; attempts: number; maxAttempts: number };

/**
 * Adds a job. Pass the transaction client to make the job part of the
 * caller's transaction. Returns false when an identical PENDING job
 * (same dedupeKey) already exists.
 */
export async function enqueue(db: Db, type: string, payload: unknown, opts: EnqueueOptions = {}): Promise<boolean> {
  const id = randomUUID();
  const runAt = opts.runAt ?? new Date();
  const maxAttempts = opts.maxAttempts ?? 5;
  // The id of the request that caused the job, so its logs can be joined up.
  const requestId = currentContext()?.requestId;
  const json = JSON.stringify(requestId ? { ...(payload as object), requestId } : (payload ?? {}));
  const inserted = await db.$executeRaw`
    INSERT INTO jobs (id, type, payload, status, attempts, "maxAttempts", "runAt", "dedupeKey", "createdAt", "updatedAt")
    VALUES (${id}, ${type}, ${json}::jsonb, 'PENDING', 0, ${maxAttempts}, ${runAt}, ${opts.dedupeKey ?? null}, NOW(), NOW())
    ON CONFLICT ("dedupeKey") WHERE status = 'PENDING' AND "dedupeKey" IS NOT NULL DO NOTHING`;
  return inserted === 1;
}

/**
 * Atomically claims up to `limit` due jobs for `workerId`. SKIP LOCKED lets
 * concurrent workers each take a disjoint set without waiting on each other.
 */
export async function claim(workerId: string, limit: number, db: Db = prisma): Promise<ClaimedJob[]> {
  return db.$queryRaw<ClaimedJob[]>`
    UPDATE jobs SET status = 'RUNNING', "lockedAt" = NOW(), "lockedBy" = ${workerId},
                    attempts = attempts + 1, "updatedAt" = NOW()
    WHERE id IN (
      SELECT id FROM jobs
      WHERE status = 'PENDING' AND "runAt" <= NOW()
      ORDER BY "runAt", id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, type, payload, attempts, "maxAttempts"`;
}

export async function complete(jobId: string, workerId: string, db: Db = prisma): Promise<void> {
  await db.$executeRaw`
    UPDATE jobs SET status = 'SUCCEEDED', "completedAt" = NOW(), "lockedAt" = NULL, "lockedBy" = NULL,
                    "lastError" = NULL, "updatedAt" = NOW()
    WHERE id = ${jobId} AND status = 'RUNNING' AND "lockedBy" = ${workerId}`;
}

/**
 * Records a failure. Retries go back to PENDING after an exponential
 * backoff; once attempts are exhausted (or the error is permanent) the job
 * moves to DEAD for an admin to inspect and retry. If a newer PENDING job
 * with the same dedupeKey exists, this one is superseded and CANCELLED.
 */
export async function fail(
  job: Pick<ClaimedJob, "id" | "attempts" | "maxAttempts">,
  workerId: string,
  err: unknown,
  opts: { permanent?: boolean; retryInMs?: number } = {},
  db: Db = prisma,
): Promise<"retry" | "dead" | "cancelled"> {
  const message = formatJobError(err);
  if (opts.permanent || !shouldRetry(job.attempts, job.maxAttempts)) {
    await db.$executeRaw`
      UPDATE jobs SET status = 'DEAD', "lastError" = ${message}, "lockedAt" = NULL, "lockedBy" = NULL,
                      "completedAt" = NOW(), "updatedAt" = NOW()
      WHERE id = ${job.id} AND "lockedBy" = ${workerId}`;
    return "dead";
  }
  const runAt = new Date(Date.now() + (opts.retryInMs === undefined ? retryDelayMs(job.attempts) : Math.min(MAX_DELAY_MS, opts.retryInMs + 1000)));
  const retried = await db.$executeRaw`
    UPDATE jobs j SET status = 'PENDING', "runAt" = ${runAt}, "lastError" = ${message},
                      "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = NOW()
    WHERE j.id = ${job.id} AND j."lockedBy" = ${workerId}
      AND NOT (j."dedupeKey" IS NOT NULL AND EXISTS (
        SELECT 1 FROM jobs o WHERE o."dedupeKey" = j."dedupeKey" AND o.status = 'PENDING' AND o.id <> j.id))`;
  if (retried === 1) return "retry";
  await db.$executeRaw`
    UPDATE jobs SET status = 'CANCELLED', "lastError" = ${message}, "lockedAt" = NULL, "lockedBy" = NULL,
                    "completedAt" = NOW(), "updatedAt" = NOW()
    WHERE id = ${job.id} AND "lockedBy" = ${workerId}`;
  return "cancelled";
}

/**
 * Returns jobs whose worker died mid-run (lock older than the timeout) to
 * PENDING, or cancels them when a newer PENDING duplicate already exists.
 * Handlers are idempotent, so re-running a half-done job is safe.
 */
export async function reapStale(db: Db = prisma, timeoutMs = LOCK_TIMEOUT_MS): Promise<number> {
  const cutoff = new Date(Date.now() - timeoutMs);
  const requeued = await db.$executeRaw`
    UPDATE jobs j SET status = 'PENDING', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = NOW(),
                      "lastError" = 'Worker lock expired; requeued.'
    WHERE j.status = 'RUNNING' AND j."lockedAt" < ${cutoff}
      AND NOT (j."dedupeKey" IS NOT NULL AND EXISTS (
        SELECT 1 FROM jobs o WHERE o."dedupeKey" = j."dedupeKey" AND o.status = 'PENDING'))`;
  const cancelled = await db.$executeRaw`
    UPDATE jobs SET status = 'CANCELLED', "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = NOW(),
                    "completedAt" = NOW(), "lastError" = 'Worker lock expired; superseded by a newer job.'
    WHERE status = 'RUNNING' AND "lockedAt" < ${cutoff}`;
  return requeued + cancelled;
}

/** Admin action: puts a DEAD job back in the queue with a fresh attempt budget. */
export async function retryDead(jobId: string, db: Db = prisma): Promise<boolean> {
  try {
    const n = await db.$executeRaw`
      UPDATE jobs SET status = 'PENDING', attempts = 0, "runAt" = NOW(), "completedAt" = NULL, "updatedAt" = NOW()
      WHERE id = ${jobId} AND status = 'DEAD'`;
    return n === 1;
  } catch (err) {
    // A PENDING job with the same dedupeKey already exists: nothing to retry.
    if (err instanceof Prisma.PrismaClientKnownRequestError) return false;
    throw err;
  }
}

export type QueueStats = Record<"PENDING" | "RUNNING" | "SUCCEEDED" | "DEAD" | "CANCELLED", number> & {
  oldestPendingAgeMs: number | null;
};

export async function queueStats(db: Db = prisma): Promise<QueueStats> {
  const rows = await db.job.groupBy({ by: ["status"], _count: { _all: true } });
  const oldest = await db.job.findFirst({
    where: { status: "PENDING", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    select: { runAt: true },
  });
  const stats: QueueStats = { PENDING: 0, RUNNING: 0, SUCCEEDED: 0, DEAD: 0, CANCELLED: 0, oldestPendingAgeMs: null };
  for (const r of rows) stats[r.status] = r._count._all;
  stats.oldestPendingAgeMs = oldest ? Date.now() - oldest.runAt.getTime() : null;
  return stats;
}

/** Deletes finished jobs older than `days`, keeping DEAD ones for inspection. */
export async function pruneFinished(days = 14, db: Db = prisma): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const { count } = await db.job.deleteMany({
    where: { status: { in: ["SUCCEEDED", "CANCELLED"] }, completedAt: { lt: cutoff } },
  });
  return count;
}
