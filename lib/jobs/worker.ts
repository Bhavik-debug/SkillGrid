// Runs claimed jobs. Used three ways:
//   - scripts/worker.ts: a long-running poller (Docker / any VM)
//   - /api/cron/jobs:    a scheduled drain (Vercel Cron, serverless)
//   - kickWorker():      a small drain right after a request (next/server after())

import { hostname } from "node:os";

import { PermanentJobError, RetryAfterError } from "@/lib/jobs/core";
import { HANDLERS, type JobHandler } from "@/lib/jobs/handlers";
import { claim, complete, fail, reapStale, type ClaimedJob } from "@/lib/jobs/queue";
import { logger } from "@/lib/server/logger";
import { runWithContext } from "@/lib/server/request-context";

const JOB_TIMEOUT_MS = 60_000;

/** Jobs queued by a request carry its id; scheduled ones run under their own. */
function requestIdOf(job: ClaimedJob): string {
  const id = (job.payload as { requestId?: unknown } | null)?.requestId;
  return typeof id === "string" && id ? id.slice(0, 64) : `job:${job.id}`;
}

export type DrainResult = { claimed: number; succeeded: number; retried: number; dead: number; cancelled: number };

export function workerId(suffix = ""): string {
  return `${hostname()}:${process.pid}${suffix ? `:${suffix}` : ""}`;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function runOne(job: ClaimedJob, worker: string, handlers: Record<string, JobHandler>, out: DrainResult) {
  return runWithContext({ requestId: requestIdOf(job) }, () => runInContext(job, worker, handlers, out));
}

async function runInContext(job: ClaimedJob, worker: string, handlers: Record<string, JobHandler>, out: DrainResult) {
  const log = logger.child({ jobId: job.id, jobType: job.type, attempt: job.attempts });
  const handler = handlers[job.type];
  const started = Date.now();
  try {
    if (!handler) throw new PermanentJobError(`No handler for job type "${job.type}"`);
    await withTimeout(handler(job.payload, { attempt: job.attempts, maxAttempts: job.maxAttempts }), JOB_TIMEOUT_MS, job.type);
    await complete(job.id, worker);
    out.succeeded++;
    log.info("job succeeded", { ms: Date.now() - started });
  } catch (err) {
    const outcome = await fail(job, worker, err, {
      permanent: err instanceof PermanentJobError,
      retryInMs: err instanceof RetryAfterError ? err.waitMs : undefined,
    });
    if (outcome === "retry") out.retried++;
    else if (outcome === "dead") out.dead++;
    else out.cancelled++;
    log[outcome === "dead" ? "error" : "warn"]("job failed", { outcome, err, ms: Date.now() - started });
  }
}

/**
 * Claims and runs up to `max` jobs in batches of `batch`, `concurrency` at a
 * time, until the queue is empty or the budget is spent.
 */
export async function drain(
  opts: { max?: number; batch?: number; concurrency?: number; worker?: string; handlers?: Record<string, JobHandler> } = {},
): Promise<DrainResult> {
  const max = opts.max ?? 50;
  const batch = opts.batch ?? 10;
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const worker = opts.worker ?? workerId();
  const handlers = opts.handlers ?? HANDLERS;
  const out: DrainResult = { claimed: 0, succeeded: 0, retried: 0, dead: 0, cancelled: 0 };

  await reapStale();
  while (out.claimed < max) {
    const jobs = await claim(worker, Math.min(batch, max - out.claimed));
    if (jobs.length === 0) break;
    out.claimed += jobs.length;
    for (let i = 0; i < jobs.length; i += concurrency) {
      await Promise.all(jobs.slice(i, i + concurrency).map((j) => runOne(j, worker, handlers, out)));
    }
  }
  return out;
}
