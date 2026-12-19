"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { deleteAccount } from "@/lib/account";
import { disconnectGithub, requestGithubSync } from "@/lib/github";
import { kickWorker } from "@/lib/jobs/kick";
import { updateProfile } from "@/lib/profiles";
import { deleteAccountInput, firstIssue, profilePatch } from "@/lib/schemas/domain";
import { userAction } from "@/lib/server/user-action";

export type ProfileActionState = { ok: boolean; message: string } | null;

type Outcome = { ok: true } | { ok: false; error: string };

function refresh() {
  revalidatePath("/profile", "layout");
  revalidatePath("/dashboard", "layout");
}

/** Saves the profile editor. Validated with the same schema as PATCH /api/v1/me/profile. */
export async function saveProfileAction(input: unknown): Promise<{ ok: boolean; message: string }> {
  const result = await userAction<Outcome>(
    "profile.update",
    async (user) => {
      const parsed = profilePatch.safeParse(input);
      if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
      await updateProfile(user, parsed.data);
      refresh();
      return { ok: true };
    },
    { onboarded: true, what: "Your profile couldn't be saved." },
  );
  return result.ok ? { ok: true, message: "Profile saved." } : { ok: false, message: result.error };
}

export async function syncGithubAction(): Promise<ProfileActionState> {
  const result = await userAction<Outcome>(
    "github.sync",
    async (user) => {
      await requestGithubSync(user.id);
      kickWorker();
      refresh();
      return { ok: true };
    },
    { what: "GitHub couldn't be synced." },
  );
  return result.ok ? { ok: true, message: "Sync started. New evidence shows up here in a minute." } : { ok: false, message: result.error };
}

export async function disconnectGithubAction(): Promise<ProfileActionState> {
  const result = await userAction<Outcome>(
    "github.disconnect",
    async (user) => {
      await disconnectGithub(user.id);
      refresh();
      return { ok: true };
    },
    { what: "GitHub couldn't be disconnected." },
  );
  return result.ok ? { ok: true, message: "GitHub disconnected. Its evidence no longer counts." } : { ok: false, message: result.error };
}

/** Deletes the account for good, then returns to the landing page. */
export async function deleteAccountAction(_prev: ProfileActionState, form: FormData): Promise<ProfileActionState> {
  const result = await userAction<Outcome>(
    "account.delete",
    async (user) => {
      const parsed = deleteAccountInput.safeParse({ confirm: String(form.get("confirm") ?? "") });
      if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
      await deleteAccount(user.id);
      return { ok: true };
    },
    { what: "Your account couldn't be deleted. Nothing was changed." },
  );
  if (!result.ok) return { ok: false, message: result.error };
  // The session row went with the account, so the cookie no longer means anything.
  redirect("/?deleted=1");
}
