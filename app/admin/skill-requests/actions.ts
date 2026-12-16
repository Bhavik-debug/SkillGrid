"use server";

import { revalidatePath } from "next/cache";

import { getAdminUser } from "@/lib/admin";
import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { notify } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { approveGroup, mergeGroup, rejectGroup, type ReviewResult } from "@/lib/skill-review";
import { scheduleScoreRecompute } from "@/lib/skill-score";

export type ReviewActionState = { ok: boolean; message: string } | null;

/**
 * Approving or merging gives every reporter a new UserSkill row. Their
 * scores are recomputed in the background (one coalesced job per user)
 * rather than serially inside the admin's request, and each reporter is told.
 */
async function toState(result: ReviewResult, adminId: string, key: string): Promise<ReviewActionState> {
  if (result.ok) {
    const userIds = result.userIds ?? [];
    await prisma.$transaction(async (tx) => {
      for (const userId of userIds) {
        await scheduleScoreRecompute(tx, userId);
        await notify(tx, {
          userId,
          type: "SKILL_REQUEST_RESOLVED",
          title: "Your skill request was reviewed",
          body: result.message,
          link: "/profile/skills",
          dedupeKey: `skill-request:${key}:${userId}`,
        });
      }
      await audit(tx, { actorId: adminId, action: "skill_request.reviewed", entityType: "skill_request", entityId: key, metadata: { users: userIds.length, message: result.message } });
    });
    await invalidate("catalog");
    kickWorker();
  }
  revalidatePath("/admin/skill-requests");
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.error };
}

const NOT_ALLOWED: ReviewActionState = { ok: false, message: "Not allowed." };

export async function approveAction(_prev: ReviewActionState, formData: FormData): Promise<ReviewActionState> {
  const admin = await getAdminUser();
  if (!admin) return NOT_ALLOWED;
  const key = String(formData.get("key") ?? "");
  return await toState(
    await approveGroup(key, {
      name: String(formData.get("name") ?? ""),
      slug: String(formData.get("slug") ?? ""),
      category: String(formData.get("category") ?? ""),
      aliases: String(formData.get("aliases") ?? ""),
      strictMatch: formData.get("strictMatch") === "on",
    }),
    admin.id,
    key,
  );
}

export async function mergeAction(_prev: ReviewActionState, formData: FormData): Promise<ReviewActionState> {
  const admin = await getAdminUser();
  if (!admin) return NOT_ALLOWED;
  const key = String(formData.get("key") ?? "");
  return await toState(
    await mergeGroup(key, String(formData.get("target") ?? ""), formData.get("addAlias") === "on"),
    admin.id,
    key,
  );
}

export async function rejectAction(_prev: ReviewActionState, formData: FormData): Promise<ReviewActionState> {
  const admin = await getAdminUser();
  if (!admin) return NOT_ALLOWED;
  const key = String(formData.get("key") ?? "");
  return await toState(await rejectGroup(key), admin.id, key);
}
