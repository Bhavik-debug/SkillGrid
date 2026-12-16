import { NextResponse } from "next/server";

import { exportUserData } from "@/lib/data-export";
import { route } from "@/lib/server/api";
import { RATE_LIMITS } from "@/lib/server/rate-limit";

// GET /api/v1/me/export -- download everything stored about the caller, as JSON.
export const GET = route({ access: "user", rateLimit: RATE_LIMITS.upload }, async ({ user }) => {
  const data = await exportUserData(user!.id);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="skillgrid-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
});
