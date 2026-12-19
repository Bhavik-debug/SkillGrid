import { checkConfig, integrations } from "@/lib/config";
import { queueStats } from "@/lib/jobs/queue";
import { kv } from "@/lib/server/kv";

/** A due job older than this means nothing is draining the queue. */
export const QUEUE_LAG_WARN_MS = 10 * 60_000;

async function cacheState(): Promise<string> {
  if (!process.env.REDIS_URL) return "memory";
  try {
    return (await kv().ping()) ? "redis" : "redis-unreachable";
  } catch {
    return "redis-unreachable";
  }
}

export type Health = { database: "ok" | "unreachable"; queue?: { pending: number; running: number; dead: number; oldestPendingAgeMs: number | null }; cache: string };

export async function checkHealth(): Promise<Health> {
  const cache = await cacheState();
  try {
    const q = await queueStats();
    return { database: "ok", queue: { pending: q.PENDING, running: q.RUNNING, dead: q.DEAD, oldestPendingAgeMs: q.oldestPendingAgeMs }, cache };
  } catch {
    return { database: "unreachable", cache };
  }
}

/**
 * Whether this instance should receive traffic. Only a dead database or broken
 * configuration says no. A lagging queue is reported but doesn't, because
 * taking web instances out of rotation wouldn't drain it.
 */
export async function checkReadiness() {
  const checks = await checkHealth();
  const { errors } = checkConfig();
  const lag = checks.queue?.oldestPendingAgeMs ?? 0;
  const warnings = [
    ...(lag > QUEUE_LAG_WARN_MS ? ["Background jobs are running late. Is a worker or cron running?"] : []),
    ...(checks.cache === "redis-unreachable" ? ["Redis is unreachable, so rate limits are not enforced."] : []),
  ];
  const ready = checks.database === "ok" && errors.length === 0;
  return {
    ready,
    // Counts, not messages: this endpoint is public.
    body: { status: !ready ? "unavailable" : warnings.length > 0 ? "degraded" : "ready", checks, warnings, configErrors: errors.length, integrations: integrations() },
  };
}
