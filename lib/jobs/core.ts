// Pure helpers for the job queue: retry scheduling and error formatting.

export const BASE_DELAY_MS = 5_000;
export const MAX_DELAY_MS = 60 * 60 * 1000;
/** A RUNNING job whose lock is older than this is assumed to belong to a dead worker. */
export const LOCK_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Exponential backoff with "equal jitter": half the delay is fixed, half
 * random, so retries from many failed jobs spread out instead of hitting a
 * recovering dependency in lockstep. `attempt` is the attempt that just
 * failed (1-based). `random` is injectable for deterministic tests.
 */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1));
  const half = exp / 2;
  return Math.round(half + random() * half);
}

/** True when another attempt is allowed after `attempts` have been made. */
export function shouldRetry(attempts: number, maxAttempts: number): boolean {
  return attempts < maxAttempts;
}

/** Error text stored on the job row: bounded so a huge stack can't bloat the table. */
export function formatJobError(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.slice(0, 1000);
}

/** Thrown when a dependency said how long to wait (a rate limit): retried then, not on the usual backoff. */
export class RetryAfterError extends Error {
  constructor(
    message: string,
    readonly waitMs: number,
  ) {
    super(message);
    this.name = "RetryAfterError";
  }
}

/** Thrown by a handler for failures that retrying cannot fix (bad payload, missing row). */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}
