import { jobsQuery } from "@/lib/schemas/api";
import { queueStats } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { ok, parseQuery, route } from "@/lib/server/api";

// GET /api/v1/admin/jobs?status=DEAD -- queue health plus the 50 most recent jobs in a status.
export const GET = route({ access: "admin" }, async ({ req }) => {
  const { status } = parseQuery(req, jobsQuery);
  const [stats, jobs] = await Promise.all([
    queueStats(),
    prisma.job.findMany({
      where: { status },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: { id: true, type: true, status: true, attempts: true, maxAttempts: true, lastError: true, runAt: true, updatedAt: true },
    }),
  ]);
  return ok({ stats, jobs });
});
