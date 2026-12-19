import { skillRequestInput } from "@/lib/schemas/domain";
import { created, ok, parseBody, route } from "@/lib/server/api";
import { AppError, conflict } from "@/lib/server/errors";
import { listOpenReports, reportSkill } from "@/lib/skill-requests";
import { recomputeUserScoresSafely } from "@/lib/skill-score";

export const GET = route({ access: "user" }, async ({ user }) => ok(await listOpenReports(user!.id)));

// POST {"name": "...", "level": "INTERMEDIATE"} -- asks for a missing skill. When the catalog
// already has it (perhaps under another spelling) it is added to the caller's skills instead (200).
export const POST = route({ access: "user" }, async ({ req, user }) => {
  const { name, level, note } = await parseBody(req, skillRequestInput);
  const r = await reportSkill(user!.id, { rawName: name, level, note });
  if (r.status === "error") {
    throw /already|pending/.test(r.error) ? conflict(r.error) : new AppError("VALIDATION_FAILED", r.error);
  }
  if (r.status === "exists") {
    await recomputeUserScoresSafely(user!.id, "SELF_RATING_CHANGED");
    return ok({ status: "exists", skill: r.skill });
  }
  return created({ status: "reported", request: r.report });
});
