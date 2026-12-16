"use server";

import { revalidatePath } from "next/cache";

import { kickWorker } from "@/lib/jobs/kick";
import { submitFeedback } from "@/lib/peer-feedback";
import { feedbackRequest, firstIssue } from "@/lib/schemas/domain";
import type { ActionResult } from "@/lib/server/action";
import { AppError } from "@/lib/server/errors";
import { userAction } from "@/lib/server/user-action";

export async function submitFeedbackAction(
  hackathonSlug: string,
  input: { toUserId: string; ratings: { slug: string; rating: number }[]; comment?: string },
): Promise<ActionResult> {
  return userAction("feedback.submit", async (user) => {
    // Server action arguments are untrusted client input.
    const parsed = feedbackRequest.safeParse({ ...input, hackathon: hackathonSlug });
    if (!parsed.success) throw new AppError("VALIDATION_FAILED", firstIssue(parsed.error));
    const { hackathon, ...feedback } = parsed.data;
    await submitFeedback(user, { slug: hackathon }, feedback);
    kickWorker();
    revalidatePath("/dashboard");
    revalidatePath(`/hackathons/${hackathon}`, "layout");
    return { ok: true as const };
  }, { what: "Your feedback couldn't be saved." });
}
