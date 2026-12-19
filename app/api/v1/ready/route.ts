import { NextResponse } from "next/server";

import { checkReadiness } from "@/lib/server/health";

export const dynamic = "force-dynamic";

// GET /api/v1/ready -- 200 when this instance can serve requests, 503 otherwise.
export async function GET() {
  const { ready, body } = await checkReadiness();
  return NextResponse.json(body, { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
