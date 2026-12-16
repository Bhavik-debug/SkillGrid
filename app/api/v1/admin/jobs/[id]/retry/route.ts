import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { retryDead } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { ok, route } from "@/lib/server/api";
import { conflict, notFound } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";

// POST /api/v1/admin/jobs/{id}/retry -- requeue a DEAD (dead-lettered) job with a fresh attempt budget.
export const POST = route<{ id: string }>({ access: "admin" }, async ({ params, user }) => {
  const jobId = id.safeParse(params.id);
  if (!jobId.success) throw notFound();
  if (!(await retryDead(jobId.data))) throw conflict("Only dead jobs can be retried, and not while an identical job is pending.");
  await audit(prisma, { actorId: user!.id, action: "job.retried", entityType: "job", entityId: jobId.data });
  kickWorker();
  return ok({ id: jobId.data, status: "PENDING" });
});
