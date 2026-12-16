// Job handlers by type. Every handler must be idempotent: a job can run more
// than once (a retry after a partial failure, or a reaped stale lock).

import { z } from "zod";

import { PermanentJobError } from "@/lib/jobs/core";

export type JobHandler = (payload: unknown) => Promise<unknown>;

const userPayload = z.object({ userId: z.string().min(1).max(64) });

function parse<T>(schema: z.ZodType<T>, payload: unknown): T {
  const r = schema.safeParse(payload);
  if (!r.success) throw new PermanentJobError(`Invalid payload: ${r.error.issues[0]?.message ?? "unknown"}`);
  return r.data;
}

// Handlers import their services lazily so the worker loads quickly and a
// module that needs optional native deps (pdf-parse) is only loaded if used.
export const HANDLERS: Record<string, JobHandler> = {
  "notification.send": async (payload) => {
    const { deliverNotification } = await import("@/lib/notifications");
    return deliverNotification(payload);
  },

  "email.send": async (payload) => {
    const p = parse(userPayload.extend({ subject: z.string().max(200), text: z.string().max(5000) }), payload);
    const { prisma } = await import("@/lib/prisma");
    const { sendEmail } = await import("@/lib/email");
    const user = await prisma.user.findUnique({ where: { id: p.userId }, select: { email: true } });
    if (!user?.email) return "no-address";
    return sendEmail({ to: user.email, subject: p.subject, text: p.text });
  },

  "score.recompute": async (payload) => {
    const { userId } = parse(userPayload, payload);
    const { recomputeUserScores } = await import("@/lib/skill-score");
    return recomputeUserScores(userId);
  },

  "peer.rebuild": async (payload) => {
    const { userId } = parse(userPayload, payload);
    const { rebuildPeerEvidence } = await import("@/lib/peer-feedback");
    const { recomputeUserScores } = await import("@/lib/skill-score");
    await rebuildPeerEvidence(userId);
    return recomputeUserScores(userId);
  },

  "invites.expire": async () => {
    const { expireInvites } = await import("@/lib/teams");
    return expireInvites();
  },

  "hackathon.reminders": async () => {
    const { sendHackathonReminders } = await import("@/lib/hackathon-reminders");
    return sendHackathonReminders();
  },

  "hackathon.sync": async () => {
    const { syncHackathons } = await import("@/lib/hackathon-feeds");
    const { invalidate } = await import("@/lib/server/cache");
    const result = await syncHackathons();
    await invalidate("hackathons");
    return result;
  },

  "jobs.prune": async () => {
    const { pruneFinished } = await import("@/lib/jobs/queue");
    return pruneFinished();
  },
};
