import { NextResponse } from "next/server";

import { checkHealth } from "@/lib/server/health";

export const dynamic = "force-dynamic";

// GET /api/v1/health -- liveness: the process answers, so this is always 200.
// A database outage is reported as "degraded" rather than an error, so an
// orchestrator doesn't restart healthy instances for it; use /ready for traffic.
export async function GET() {
  const started = Date.now();
  const checks = await checkHealth();
  return NextResponse.json(
    { status: checks.database === "ok" ? "ok" : "degraded", checks, ms: Date.now() - started },
    { headers: { "Cache-Control": "no-store" } },
  );
}
