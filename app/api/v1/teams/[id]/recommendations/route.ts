import { recommendationsQuery } from "@/lib/schemas/api";
import { ok, parseQuery, route } from "@/lib/server/api";
import { notFound } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { recommendForTeam } from "@/lib/team-formation";

// GET /api/v1/teams/{id}/recommendations?skills=react:3,postgresql
// Ranked, explained candidates for the team plus a greedy plan for its open
// seats. Members only. `skills` overrides the team's "looking for" list.
export const GET = route<{ id: string }>({ access: "onboarded" }, async ({ req, params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  const q = parseQuery(req, recommendationsQuery);
  return ok(await recommendForTeam(user!.id, teamId.data, { override: q.skills, limit: q.limit, target: q.target, fullSelfCredit: q.selfCredit === "full" }));
});
