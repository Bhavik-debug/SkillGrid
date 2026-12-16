// Periodic jobs. Each is enqueued with a dedupe key naming its time bucket,
// so calling schedulePeriodic() from every worker tick, every cron hit and
// every instance at once still yields exactly one job per bucket.

import { enqueue, type Db } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";

export const PERIODIC: { type: string; everyMs: number }[] = [
  { type: "invites.expire", everyMs: 15 * 60_000 },
  { type: "hackathon.reminders", everyMs: 60 * 60_000 },
  { type: "hackathon.sync", everyMs: 24 * 60 * 60_000 },
  { type: "github.resync", everyMs: 24 * 60 * 60_000 },
  // Cheap when nobody is behind. Picks up a new SCORING_VERSION within minutes of a deploy.
  { type: "scores.policy", everyMs: 15 * 60_000 },
  { type: "jobs.prune", everyMs: 24 * 60 * 60_000 },
];

export function bucketKey(type: string, everyMs: number, now: Date): string {
  return `periodic:${type}:${Math.floor(now.getTime() / everyMs)}`;
}

export async function schedulePeriodic(now = new Date(), db: Db = prisma): Promise<string[]> {
  const queued: string[] = [];
  for (const p of PERIODIC) {
    const key = bucketKey(p.type, p.everyMs, now);
    // The unique index only covers PENDING rows, so also skip a bucket that already ran.
    if (await db.job.findFirst({ where: { dedupeKey: key }, select: { id: true } })) continue;
    if (await enqueue(db, p.type, {}, { dedupeKey: key, maxAttempts: 3 })) {
      queued.push(p.type);
    }
  }
  return queued;
}
