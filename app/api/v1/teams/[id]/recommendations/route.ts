import { z } from "zod";

import { ok, parseQuery, route } from "@/lib/server/api";
import { notFound } from "@/lib/server/errors";
import { id, listOf, weightedSkill } from "@/lib/server/schemas";
import { recommendForTeam } from "@/lib/team-formation";

const query = z.object({ skills: listOf(weightedSkill, 10), limit: z.coerce.number().int().min(1).max(50).default(20) });

// GET /api/v1/teams/{id}/recommendations?skills=react:3,postgresql
// Ranked, explained candidates for the team plus a greedy plan for its open
// seats. Members only. `skills` overrides the team's "looking for" list.
export const GET = route<{ id: string }>({ access: "onboarded" }, async ({ req, params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  const q = parseQuery(req, query);
  return ok(await recommendForTeam(user!.id, teamId.data, { override: q.skills, limit: q.limit }));
});
