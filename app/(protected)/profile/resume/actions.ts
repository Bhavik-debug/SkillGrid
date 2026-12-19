"use server";

import { revalidatePath } from "next/cache";

import { kickWorker } from "@/lib/jobs/kick";
import { activateResume, deleteResume, retryResume, uploadResume } from "@/lib/resumes";
import type { ActionResult } from "@/lib/server/action";
import { userAction } from "@/lib/server/user-action";

// Used by /profile/resume and by onboarding's resume step.

function refresh() {
  revalidatePath("/dashboard");
  revalidatePath("/profile", "layout");
}

/** Stores the file and queues reading it. The page then follows its status. */
export async function uploadResumeAction(formData: FormData): Promise<ActionResult<{ id: string }>> {
  return userAction("resume.upload", async (user) => {
    const file = formData.get("resume");
    if (!(file instanceof File) || file.size === 0) {
      return { ok: false as const, code: "VALIDATION_FAILED" as const, error: "Choose a PDF to upload.", requestId: "" };
    }
    const { id } = await uploadResume(user.id, file);
    kickWorker();
    refresh();
    return { ok: true as const, id };
  }, { what: "Your resume couldn't be uploaded." });
}

export async function retryResumeAction(id: string): Promise<ActionResult> {
  return userAction("resume.retry", async (user) => {
    await retryResume(user.id, String(id));
    kickWorker();
    refresh();
    return { ok: true as const };
  });
}

export async function selectResumeAction(id: string): Promise<ActionResult> {
  return userAction("resume.activate", async (user) => {
    await activateResume(user.id, String(id));
    refresh();
    return { ok: true as const };
  }, { what: "The resume couldn't be switched." });
}

export async function deleteResumeAction(id: string): Promise<ActionResult> {
  return userAction("resume.delete", async (user) => {
    await deleteResume(user.id, String(id));
    refresh();
    return { ok: true as const };
  }, { what: "The resume couldn't be deleted." });
}
