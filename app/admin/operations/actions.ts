"use server";

import { revalidatePath } from "next/cache";

import { getAdminUser } from "@/lib/admin";
import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { retryDead } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";

/** Requeues a dead-lettered job. Admin-only, audited. */
export async function retryJobAction(formData: FormData): Promise<void> {
  const admin = await getAdminUser();
  if (!admin) return;
  const id = String(formData.get("id") ?? "").slice(0, 64);
  if (id && (await retryDead(id))) {
    await audit(prisma, { actorId: admin.id, action: "job.retried", entityType: "job", entityId: id });
    kickWorker();
  }
  revalidatePath("/admin/operations");
}
