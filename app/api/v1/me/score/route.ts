import { ok, route } from "@/lib/server/api";
import { explainUserScores } from "@/lib/skill-score";

// GET /api/v1/me/score -- the caller's evidence score, per-skill breakdown by source, and history.
export const GET = route({ access: "user" }, async ({ user }) => ok(await explainUserScores(user!.id)));
