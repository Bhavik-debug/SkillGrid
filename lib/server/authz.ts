// Authentication and authorisation for server code.
//
// The session cookie identifies the user; everything else -- role,
// onboarding state -- is read from the database on each request, so a
// stale or tampered session can never carry elevated privileges.

import type { UserRole } from "@prisma/client";

import { auth } from "@/auth";
import { isAdminEmail } from "@/lib/admin-emails";
import { prisma } from "@/lib/prisma";
import { forbidden, unauthenticated } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";

export type SessionUser = { id: string; email: string | null; role: UserRole; onboarded: boolean };

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, role: true, suspendedAt: true, profile: { select: { onboardingCompletedAt: true } } },
  });
  // Suspending deletes the user's sessions; this covers one created in the same instant.
  if (!user || user.suspendedAt) return null;

  let role = user.role;
  // Bootstrap: an address listed in ADMIN_EMAILS is promoted once, in the DB,
  // and audited. Removing it from the env later does not demote -- that is
  // a deliberate admin action, so a deploy typo can't lock admins out.
  if (role !== "ADMIN" && isAdminEmail(user.email, process.env.ADMIN_EMAILS)) {
    await prisma.$transaction([
      prisma.user.update({ where: { id }, data: { role: "ADMIN" } }),
      prisma.auditLog.create({
        data: { actorId: null, action: "user.role_bootstrapped", entityType: "user", entityId: id, metadata: { role: "ADMIN" } },
      }),
    ]);
    logger.info("admin role bootstrapped from ADMIN_EMAILS", { userId: id });
    role = "ADMIN";
  }
  return { id: user.id, email: user.email, role, onboarded: user.profile?.onboardingCompletedAt != null };
}

export async function requireUser(opts: { onboarded?: boolean } = {}): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw unauthenticated();
  if (opts.onboarded && !user.onboarded) throw forbidden("Finish setting up your profile first.");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw forbidden();
  return user;
}
