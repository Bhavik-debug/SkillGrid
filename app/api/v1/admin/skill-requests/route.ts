import { ok, route } from "@/lib/server/api";
import { listReviewQueue } from "@/lib/skill-review";

// GET /api/v1/admin/skill-requests -- pending requests, grouped by normalised name.
export const GET = route({ access: "admin" }, async () => ok(await listReviewQueue()));
