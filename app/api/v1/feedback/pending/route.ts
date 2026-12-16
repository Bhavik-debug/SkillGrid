import { listPendingFeedback } from "@/lib/peer-feedback";
import { ok, route } from "@/lib/server/api";

// GET /api/v1/feedback/pending -- ended hackathons whose teammates the caller can still rate.
export const GET = route({ access: "onboarded" }, async ({ user }) => ok(await listPendingFeedback(user!.id)));
