import type { Db } from "@/lib/jobs/queue";
import type { Actor } from "@/lib/policy";

/** The facts about a user that can() needs, read inside the caller's transaction when there is one. */
export async function loadActor(db: Db, userId: string): Promise<Actor | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, suspendedAt: true, profile: { select: { onboardingCompletedAt: true } } },
  });
  return user && { id: user.id, role: user.role, onboarded: user.profile?.onboardingCompletedAt != null, suspended: user.suspendedAt !== null };
}
