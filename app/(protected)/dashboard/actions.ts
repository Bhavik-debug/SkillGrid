"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { endGuide, markGuideStepSeen } from "@/lib/guide";
import { ACK_STEPS, type GuideStepId } from "@/lib/guide-core";
import { userAction } from "@/lib/server/user-action";

// Server actions for the dashboard's getting-started guide. The actor is
// always the session user; the form only names a step.

/** "Hide guide": ends the guide for good. */
export async function hideGuideAction(): Promise<void> {
  await userAction("guide.hide", (user) => endGuide(user.id));
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

/** Marks an acknowledgeable step as seen. The invites step then opens /invites. */
export async function ackGuideStepAction(formData: FormData): Promise<void> {
  const step = formData.get("step");
  if (typeof step !== "string") return;
  if (!ACK_STEPS.includes(step as GuideStepId)) return;
  await userAction("guide.ack", (user) => markGuideStepSeen(user.id, step as GuideStepId));
  revalidatePath("/dashboard");
  if (step === "invites") redirect("/invites");
}
