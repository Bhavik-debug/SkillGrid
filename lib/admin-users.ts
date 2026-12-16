// Member management for admins. Every change is audited in the same transaction.

import type { Prisma } from "@prisma/client";

import { audit } from "@/lib/audit";
import { can, type Actor } from "@/lib/policy";
import { prisma } from "@/lib/prisma";
import type { UserAdminPatch } from "@/lib/schemas/domain";
import { invalidate } from "@/lib/server/cache";
import { conflict, forbidden, notFound } from "@/lib/server/errors";
import { decodeCursor, pageOf } from "@/lib/server/pagination";

export function requireAdminActor(actor: Actor): void {
  const allowed = can(actor, "admin.access", undefined);
  if (!allowed.ok) throw forbidden(allowed.error);
}

const SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
  lastActiveAt: true,
  suspendedAt: true,
  suspendedReason: true,
  isDemo: true,
  profile: { select: { onboardingCompletedAt: true, evidenceScore: true } },
  _count: { select: { teamMemberships: true } },
} as const satisfies Prisma.UserSelect;

export type AdminUserRow = Prisma.UserGetPayload<{ select: typeof SELECT }>;

export async function listUsers(
  actor: Actor,
  opts: { q?: string; filter?: "all" | "admins" | "suspended"; cursor?: string | null; limit?: number } = {},
): Promise<{ items: AdminUserRow[]; nextCursor: string | null }> {
  requireAdminActor(actor);
  const limit = Math.min(50, Math.max(1, opts.limit ?? 25));
  const after = decodeCursor(opts.cursor);
  const q = opts.q?.trim().slice(0, 100);
  const and: Prisma.UserWhereInput[] = [];
  if (q) and.push({ OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] });
  if (opts.filter === "admins") and.push({ role: "ADMIN" });
  if (opts.filter === "suspended") and.push({ suspendedAt: { not: null } });
  if (after) and.push({ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] });
  const rows = await prisma.user.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: SELECT,
  });
  return pageOf(rows, limit);
}

export async function updateUser(actor: Actor, userId: string, patch: UserAdminPatch): Promise<AdminUserRow> {
  requireAdminActor(actor);
  // An admin who demotes or suspends themselves could leave nobody in charge.
  if (userId === actor.id) throw conflict("You can't change your own role or suspend yourself.");
  const row = await prisma.$transaction(async (tx) => {
    const [target] = await tx.$queryRaw<{ role: string; suspendedAt: Date | null }[]>`
      SELECT role::text, "suspendedAt" FROM users WHERE id = ${userId} FOR UPDATE`;
    if (!target) throw notFound("That user doesn't exist.");

    if (patch.action === "set_role") {
      if (patch.role === "ADMIN" && target.suspendedAt) throw conflict("Reinstate this account before making it an admin.");
      await tx.user.update({ where: { id: userId }, data: { role: patch.role } });
      if (target.role !== patch.role) {
        await audit(tx, { actorId: actor.id, action: "user.role_changed", entityType: "user", entityId: userId, metadata: { from: target.role, to: patch.role } });
      }
    } else if (patch.action === "suspend") {
      if (target.role === "ADMIN") throw conflict("Remove the admin role before suspending this account.");
      await tx.user.update({ where: { id: userId }, data: { suspendedAt: target.suspendedAt ?? new Date(), suspendedReason: patch.reason } });
      // Signs them out everywhere at once.
      await tx.session.deleteMany({ where: { userId } });
      await tx.teamInvite.updateMany({ where: { userId, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: new Date() } });
      await audit(tx, { actorId: actor.id, action: "user.suspended", entityType: "user", entityId: userId, metadata: { reason: patch.reason } });
    } else {
      await tx.user.update({ where: { id: userId }, data: { suspendedAt: null, suspendedReason: null } });
      if (target.suspendedAt) await audit(tx, { actorId: actor.id, action: "user.reinstated", entityType: "user", entityId: userId });
    }
    return tx.user.findUniqueOrThrow({ where: { id: userId }, select: SELECT });
  });
  await invalidate(`profile:${userId}`);
  return row;
}
