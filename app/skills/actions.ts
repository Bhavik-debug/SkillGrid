"use server";

import { revalidatePath } from "next/cache";

import { getEvidenceSnapshot } from "@/lib/evidence";
import { prisma } from "@/lib/prisma";
import { userAction } from "@/lib/server/user-action";
import type { ReportInput, ReportResult } from "@/lib/skill-report-input";
import { cancelReport, reportSkill } from "@/lib/skill-requests";
import { recomputeUserScoresSafely } from "@/lib/skill-score";
import type { EvidenceSnapshot } from "@/lib/skill-suggestions";
import { isSkillRatingLevel, type UserSkillEntry } from "@/lib/skills";
import { addUserSkill, removeUserSkill, setUserSkillLevel } from "@/lib/user-skills";

// Server actions behind the SkillPicker (app/ui/skill-picker), shared by
// onboarding and /profile/skills -- both save as the user goes.

function revalidateSkillPages() {
  revalidatePath("/dashboard");
  revalidatePath("/profile", "layout");
}

const changed = async (userId: string) => {
  await recomputeUserScoresSafely(userId, "SELF_RATING_CHANGED");
  revalidateSkillPages();
};

const WHAT = "Your skills couldn't be saved.";

export type SkillActionResult = { ok: true; skill: UserSkillEntry } | { ok: false; error: string };

export async function addUserSkillAction(slug: string, level: string): Promise<SkillActionResult> {
  return userAction<SkillActionResult>("skill.add", async (user) => {
    if (!isSkillRatingLevel(level)) return { ok: false, error: "Invalid comfort level." };
    const skill = await addUserSkill(user.id, String(slug), level);
    if (!skill) return { ok: false, error: "That skill isn't in the catalog." };
    await changed(user.id);
    return { ok: true, skill };
  }, { what: WHAT });
}

export async function setUserSkillLevelAction(slug: string, level: string): Promise<SkillActionResult> {
  return userAction<SkillActionResult>("skill.set", async (user) => {
    if (!isSkillRatingLevel(level)) return { ok: false, error: "Invalid comfort level." };
    const skill = await setUserSkillLevel(user.id, String(slug), level);
    if (!skill) return { ok: false, error: "You haven't added that skill." };
    await changed(user.id);
    return { ok: true, skill };
  }, { what: WHAT });
}

export async function removeUserSkillAction(slug: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return userAction<{ ok: true }>("skill.remove", async (user) => {
    await removeUserSkill(user.id, String(slug));
    await changed(user.id);
    return { ok: true };
  }, { what: WHAT });
}

export async function reportSkillAction(input: ReportInput): Promise<ReportResult> {
  const result = await userAction<ReportResult>("skill.report", async (user) => {
    const r = await reportSkill(user.id, input);
    // "exists" means the skill was added straight to the user's list.
    if (r.status === "exists") await recomputeUserScoresSafely(user.id, "SELF_RATING_CHANGED");
    if (r.status !== "error") revalidateSkillPages();
    return r;
  }, { what: "Your skill request couldn't be sent." });
  return "ok" in result ? { status: "error", error: result.error } : result;
}

export async function cancelReportAction(id: string): Promise<{ ok: boolean }> {
  return userAction<{ ok: boolean }>("skill.report_cancel", async (user) => {
    const ok = await cancelReport(user.id, String(id));
    if (ok) revalidateSkillPages();
    return { ok };
  });
}

/** Onboarding asks again after a resume is read or GitHub syncs. Null when it couldn't be loaded. */
export async function getEvidenceSnapshotAction(): Promise<EvidenceSnapshot | null> {
  const result = await userAction("evidence.snapshot", async (user) => {
    const profile = await prisma.profile.findUnique({ where: { userId: user.id }, select: { activeResumeId: true } });
    return getEvidenceSnapshot(user.id, profile?.activeResumeId ?? null);
  });
  return "ok" in result ? null : result;
}
