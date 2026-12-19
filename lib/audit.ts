// Append-only audit trail. Written in the same transaction as the action it
// records, so the log can't claim something happened that rolled back.

import type { Prisma } from "@prisma/client";

import type { Db } from "@/lib/jobs/queue";

export type AuditEntry = {
  actorId: string | null;
  action: string; // dotted verb, e.g. "team.lead_transferred"
  entityType: "team" | "invite" | "hackathon" | "skill_request" | "user" | "job" | "feedback" | "profile";
  entityId: string;
  metadata?: Record<string, unknown>;
};

export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: e.actorId,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      metadata: (e.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });
}
