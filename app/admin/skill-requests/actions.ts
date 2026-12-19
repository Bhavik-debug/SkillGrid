"use server";

import { revalidatePath } from "next/cache";

import type { SessionUser } from "@/lib/server/authz";
import { userAction } from "@/lib/server/user-action";
import { approveGroup, mergeGroup, rejectGroup, type ReviewResult } from "@/lib/skill-review";

export type ReviewActionState = { ok: boolean; message: string } | null;

// lib/skill-review.ts checks the admin role; these only read the form.
async function review(name: string, work: (admin: SessionUser) => Promise<ReviewResult>): Promise<ReviewActionState> {
  const result = await userAction<ReviewResult>(name, work, { what: "The review couldn't be saved." });
  revalidatePath("/admin/skill-requests");
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.error };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function approveAction(_prev: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  return review("skill_request.approve", (admin) =>
    approveGroup(admin, text(form, "key"), {
      name: text(form, "name"),
      slug: text(form, "slug"),
      category: text(form, "category"),
      aliases: text(form, "aliases"),
      strictMatch: form.get("strictMatch") === "on",
    }),
  );
}

export async function mergeAction(_prev: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  return review("skill_request.merge", (admin) => mergeGroup(admin, text(form, "key"), text(form, "target"), form.get("addAlias") === "on"));
}

export async function rejectAction(_prev: ReviewActionState, form: FormData): Promise<ReviewActionState> {
  return review("skill_request.reject", (admin) => rejectGroup(admin, text(form, "key"), text(form, "reason")));
}
