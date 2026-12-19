"use server";

import { revalidatePath } from "next/cache";

import { updateUser } from "@/lib/admin-users";
import { firstIssue, userAdminPatch } from "@/lib/schemas/domain";
import { userAction } from "@/lib/server/user-action";

import type { AdminActionState } from "../AdminForm";

const DONE = { set_role: "Role changed.", suspend: "Account suspended and signed out.", reinstate: "Account reinstated." } as const;

/** Role change, suspension or reinstatement. lib/admin-users.ts checks the admin role. */
export async function updateUserAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const raw = Object.fromEntries(["action", "role", "reason"].flatMap((k) => (form.has(k) ? [[k, String(form.get(k))]] : [])));
  const result = await userAction<{ ok: true; message: string } | { ok: false; error: string }>("admin.user_update", async (admin) => {
    const patch = userAdminPatch.safeParse(raw);
    if (!patch.success) return { ok: false, error: firstIssue(patch.error) };
    await updateUser(admin, String(form.get("id") ?? ""), patch.data);
    return { ok: true, message: DONE[patch.data.action] };
  });
  revalidatePath("/admin/users");
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.error };
}
