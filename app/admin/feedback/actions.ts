"use server";

import { revalidatePath } from "next/cache";

import { setCommentHidden } from "@/lib/peer-feedback";
import { userAction } from "@/lib/server/user-action";

import type { AdminActionState } from "../AdminForm";

export async function moderateCommentAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const hidden = form.get("hidden") === "true";
  const result = await userAction<{ ok: true }>("admin.comment", async (admin) => {
    await setCommentHidden(admin, String(form.get("id") ?? ""), hidden);
    return { ok: true };
  });
  revalidatePath("/admin/feedback");
  return result.ok ? { ok: true, message: hidden ? "Comment hidden." : "Comment shown again." } : { ok: false, message: result.error };
}
