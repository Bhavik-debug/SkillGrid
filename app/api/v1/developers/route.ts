import { findTeammates } from "@/lib/discovery";
import { developersQuery } from "@/lib/schemas/api";
import { ok, parseQuery, route } from "@/lib/server/api";

// GET /api/v1/developers?skill=react&skill=postgresql&minScore=40&sort=verified -- developer discovery.
// With skills, "score" ranks by the summed score on them (each must be >= minScore).
export const GET = route({ access: "onboarded" }, async ({ req, user }) => {
  const q = parseQuery(req, developersQuery);
  const { items, hasMore, nextCursor } = await findTeammates(
    user!.id,
    {
      skills: q.skill,
      minScore: q.minScore,
      interest: q.interest ?? null,
      availability: q.availability ?? null,
      hackathon: q.hackathon ?? null,
      sort: q.sort,
      cursor: q.cursor ?? null,
      page: q.page,
    },
    q.limit,
  );
  return ok(items, { nextCursor, hasMore, ...(q.cursor ? {} : { page: q.page }) });
});
