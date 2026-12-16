import { NextResponse } from "next/server";

import { queueStats } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { kv } from "@/lib/server/kv";

export const dynamic = "force-dynamic";

// GET /api/v1/health -- liveness/readiness for load balancers and Docker.
// 200 when the database answers; Redis is reported but optional.
export async function GET() {
  const started = Date.now();
  const checks: Record<string, unknown> = {};
  let healthy = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
    const q = await queueStats();
    checks.queue = { pending: q.PENDING, running: q.RUNNING, dead: q.DEAD, oldestPendingAgeMs: q.oldestPendingAgeMs };
  } catch {
    healthy = false;
    checks.database = "unreachable";
  }
  try {
    checks.cache = process.env.REDIS_URL ? ((await kv().ping()) ? "redis" : "redis-unreachable") : "memory";
  } catch {
    checks.cache = "redis-unreachable";
  }
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks, ms: Date.now() - started },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
