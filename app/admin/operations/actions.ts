"use server";

import { revalidatePath } from "next/cache";

import { requireAdminActor } from "@/lib/admin-users";
import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { retryDead } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { userAction } from "@/lib/server/user-action";

import type { AdminActionState } from "../AdminForm";

/** Requeues a dead-lettered job. Admin-only, audited. */
export async function retryJobAction(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const result = await userAction<{ ok: true } | { ok: false; error: string }>("admin.job_retry", async (admin) => {
    requireAdminActor(admin);
    const id = String(formData.get("id") ?? "").slice(0, 64);
    if (!(await retryDead(id))) return { ok: false, error: "That job isn't waiting for a retry any more." };
    await audit(prisma, { actorId: admin.id, action: "job.retried", entityType: "job", entityId: id });
    kickWorker();
    return { ok: true };
  });
  revalidatePath("/admin/operations");
  return result.ok ? { ok: true, message: "Queued again." } : { ok: false, message: result.error };
}
