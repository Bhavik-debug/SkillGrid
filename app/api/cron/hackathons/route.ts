import { NextResponse, type NextRequest } from "next/server";

import { syncAndRevalidate } from "@/lib/hackathon-feeds";
import { invalidate } from "@/lib/server/cache";
import { isCronAuthorised } from "@/lib/server/cron-auth";

// Fetching ~15 feed pages and saving a few hundred rows takes well over the default.
export const maxDuration = 60;

// GET /api/cron/hackathons -- Vercel Cron (vercel.json) calls this daily with
// "Authorization: Bearer $CRON_SECRET". Without CRON_SECRET set, it refuses everyone.
export async function GET(request: NextRequest) {
  if (!isCronAuthorised(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await syncAndRevalidate();
  await invalidate("hackathons");
  return NextResponse.json(result);
}
