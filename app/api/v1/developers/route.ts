import { z } from "zod";

import { findTeammates } from "@/lib/discovery";
import { isInterestTag, AVAILABILITY_OPTIONS } from "@/lib/onboarding-options";
import { ok, parseQuery, route } from "@/lib/server/api";
import { listOf, page, slug } from "@/lib/server/schemas";

const query = z.object({
  skill: listOf(slug, 3),
  minScore: z.coerce.number().int().min(0).max(100).default(0),
  interest: z.string().refine(isInterestTag, "unknown interest").optional(),
  availability: z.enum(AVAILABILITY_OPTIONS as unknown as [string, ...string[]]).optional(),
  hackathon: slug.optional(),
  page,
});

// GET /api/v1/developers?skill=react&skill=postgresql&minScore=40 -- developer discovery.
// With skills, ranked by the summed score on them (each must be >= minScore).
export const GET = route({ access: "onboarded" }, async ({ req, user }) => {
  const q = parseQuery(req, query);
  const result = await findTeammates(user!.id, {
    skills: q.skill,
    minScore: q.minScore,
    interest: (q.interest as Parameters<typeof findTeammates>[1]["interest"]) ?? null,
    availability: (q.availability as Parameters<typeof findTeammates>[1]["availability"]) ?? null,
    hackathon: q.hackathon ?? null,
    page: q.page,
  });
  return ok(result.items, { page: q.page, hasMore: result.hasMore });
});
