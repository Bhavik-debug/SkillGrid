"use server";

import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { firstIssue, onboardingInput } from "@/lib/schemas/domain";
import { userAction } from "@/lib/server/user-action";
import { recomputeUserScoresSafely } from "@/lib/skill-score";
import { countSkillsAndPendingReports } from "@/lib/user-skills";

export type SubmitPayload = {
  interestTags: string[];
  availability: string | null;
  projectLinks: string[];
};

/**
 * The last onboarding step. Skills, the resume and GitHub are already saved by
 * then, so this stores the rest and marks the profile complete. On success it
 * redirects and never returns.
 */
export async function submitOnboardingAction(payload: SubmitPayload): Promise<{ ok: false; error: string }> {
  return userAction<{ ok: false; error: string }>("onboarding.submit", async (user) => {
    const { skills, pendingReports } = await countSkillsAndPendingReports(user.id);
    if (skills + pendingReports === 0) return { ok: false, error: "Please add at least one skill." };

    const parsed = onboardingInput.safeParse(payload);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const data = { ...parsed.data, onboardingCompletedAt: new Date() };
    await prisma.profile.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    await recomputeUserScoresSafely(user.id, "SELF_RATING_CHANGED");
    redirect("/dashboard");
  }, { what: "Your profile couldn't be saved." });
}
