// Drains a few jobs right after the current response is sent, so a
// notification shows up within seconds even without a dedicated worker.
// The cron drain and the standalone worker remain the safety net: if this
// instance is frozen before it finishes, the jobs are still in the table.

import { after } from "next/server";

import { logger } from "@/lib/server/logger";

export function kickWorker(): void {
  if (process.env.NODE_ENV === "test" || process.env.JOBS_INLINE_DRAIN === "off") return;
  try {
    after(async () => {
      const { drain } = await import("@/lib/jobs/worker");
      await drain({ max: 20 }).catch((err) => logger.warn("inline job drain failed", { err }));
    });
  } catch (err) {
    // Outside a request scope (scripts): the worker or cron will pick the jobs up.
    logger.debug("kickWorker skipped outside request scope", { err });
  }
}
