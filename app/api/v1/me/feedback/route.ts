import { getReceivedFeedback } from "@/lib/peer-feedback";
import { ok, route } from "@/lib/server/api";

// GET /api/v1/me/feedback -- averaged ratings and comments about the caller. Never says who gave them.
export const GET = route({ access: "user" }, async ({ user }) => ok(await getReceivedFeedback(user!.id)));
