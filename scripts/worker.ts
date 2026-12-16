// Long-running job worker: `npm run worker`.
//
// Loop: enqueue due periodic jobs (idempotent per time bucket), drain the
// queue, sleep briefly when idle. Run as many replicas as you like: claims
// use FOR UPDATE SKIP LOCKED, so workers never take the same job.
// SIGTERM/SIGINT finish the current batch before exiting (no half-run jobs
// left locked until the stale-lock timeout).

import { schedulePeriodic } from "../lib/jobs/scheduler";
import { drain, workerId } from "../lib/jobs/worker";
import { prisma } from "../lib/prisma";
import { logger } from "../lib/server/logger";

const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 2000);
const SCHEDULE_EVERY_MS = 60_000;
const id = workerId("worker");
let stopping = false;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  logger.info("worker started", { workerId: id });
  let lastSchedule = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastSchedule > SCHEDULE_EVERY_MS) {
        const queued = await schedulePeriodic();
        if (queued.length) logger.info("periodic jobs queued", { queued });
        lastSchedule = Date.now();
      }
      const r = await drain({ max: 100, worker: id });
      if (r.claimed === 0) await sleep(IDLE_MS);
    } catch (err) {
      // e.g. database restarting: back off and keep the process alive.
      logger.error("worker loop error", { err });
      await sleep(IDLE_MS * 5);
    }
  }
  await prisma.$disconnect();
  logger.info("worker stopped", { workerId: id });
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    logger.info("worker shutting down", { signal });
    stopping = true;
  });
}

main().catch((err) => {
  logger.error("worker crashed", { err });
  process.exit(1);
});
