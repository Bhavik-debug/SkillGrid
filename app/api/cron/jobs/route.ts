import { NextResponse, type NextRequest } from "next/server";

import { schedulePeriodic } from "@/lib/jobs/scheduler";
import { drain } from "@/lib/jobs/worker";
import { isCronAuthorised } from "@/lib/server/cron-auth";

export const maxDuration = 60;

// GET /api/cron/jobs -- scheduled queue drain for serverless deployments
// (Vercel Cron). Enqueues due periodic jobs, then runs queued jobs for up to
// ~50s. With the Docker worker running this is redundant but harmless.
export async function GET(request: NextRequest) {
  if (!isCronAuthorised(request.headers.get("authorization"))) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Unauthorized" } }, { status: 401 });
  }
  const scheduled = await schedulePeriodic();
  const result = await drain({ max: 200 });
  return NextResponse.json({ data: { scheduled, ...result } });
}
