"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { markRead, setPreferences } from "@/lib/notifications";
import { NOTIFICATION_TYPES } from "@/lib/notifications-core";
import { userAction } from "@/lib/server/user-action";

/** Marks one notification (form field `id`) or all of them (no id) read. Scoped to the session user. */
export async function markReadAction(formData: FormData): Promise<void> {
  await userAction("notifications.read", async (user) => {
    const id = formData.get("id");
    await markRead(user.id, typeof id === "string" && id ? [id.slice(0, 64)] : "all");
  });
  revalidatePath("/notifications");
}

export type PrefsState = { ok: boolean; message: string } | null;

/** Saves the preferences form: checkboxes named `<TYPE>:inApp` and `<TYPE>:email`. */
export async function savePreferencesAction(_prev: PrefsState, formData: FormData): Promise<PrefsState> {
  const prefs = NOTIFICATION_TYPES.map((type) => ({
    type,
    inApp: formData.get(`${type}:inApp`) === "on",
    email: formData.get(`${type}:email`) === "on",
  }));
  const parsed = z.array(z.object({ type: z.enum(NOTIFICATION_TYPES), inApp: z.boolean(), email: z.boolean() })).safeParse(prefs);
  if (!parsed.success) return { ok: false, message: "Invalid preferences." };
  const saved = await userAction<{ ok: true }>("notifications.preferences", async (user) => {
    await setPreferences(user.id, parsed.data);
    return { ok: true };
  });
  if (!saved.ok) return { ok: false, message: saved.error };
  revalidatePath("/notifications");
  return { ok: true, message: "Preferences saved." };
}
