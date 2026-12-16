import { NextResponse } from "next/server";

import { openApiDocument } from "@/lib/openapi";

// GET /api/v1/openapi.json -- the API description (public; describes, never exposes, data).
export function GET() {
  return NextResponse.json(openApiDocument, { headers: { "Cache-Control": "public, max-age=300" } });
}
