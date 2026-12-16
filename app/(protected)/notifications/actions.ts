"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth } from "@/auth";
import { markRead, setPreferences } from "@/lib/notifications";
import { NOTIFICATION_TYPES } from "@/lib/notifications-core";

async function sessionUserId(): Promise<string | null> {
  return (await auth())?.user?.id ?? null;
}

/** Marks one notification (form field `id`) or all of them (no id) read. Scoped to the session user. */
export async function markReadAction(formData: FormData): Promise<void> {
  const userId = await sessionUserId();
  if (!userId) return;
  const id = formData.get("id");
  await markRead(userId, typeof id === "string" && id ? [id.slice(0, 64)] : "all");
  revalidatePath("/notifications");
}

export type PrefsState = { ok: boolean; message: string } | null;

/** Saves the preferences form: checkboxes named `<TYPE>:inApp` and `<TYPE>:email`. */
export async function savePreferencesAction(_prev: PrefsState, formData: FormData): Promise<PrefsState> {
  const userId = await sessionUserId();
  if (!userId) return { ok: false, message: "Please sign in again." };
  const prefs = NOTIFICATION_TYPES.map((type) => ({
    type,
    inApp: formData.get(`${type}:inApp`) === "on",
    email: formData.get(`${type}:email`) === "on",
  }));
  const parsed = z.array(z.object({ type: z.enum(NOTIFICATION_TYPES), inApp: z.boolean(), email: z.boolean() })).safeParse(prefs);
  if (!parsed.success) return { ok: false, message: "Invalid preferences." };
  await setPreferences(userId, parsed.data);
  revalidatePath("/notifications");
  return { ok: true, message: "Preferences saved." };
}
