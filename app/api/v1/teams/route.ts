import { z } from "zod";

import { created, ok, parseBody, route } from "@/lib/server/api";
import { unwrapRule } from "@/lib/server/errors";
import { id, slug } from "@/lib/server/schemas";
import { createTeam, listMyTeams } from "@/lib/teams";

const body = z.object({
  hackathonId: id,
  name: z.string().trim().min(2).max(60),
  description: z.string().max(500).optional(),
  lookingFor: z.array(slug).max(5).default([]),
  listed: z.boolean().default(false),
});

// GET /api/v1/teams -- the caller's teams, one per hackathon.
export const GET = route({ access: "onboarded" }, async ({ user }) => ok(await listMyTeams(user!.id)));

// POST /api/v1/teams -- create a team; the caller becomes its lead.
export const POST = route({ access: "onboarded" }, async ({ req, user }) => {
  const input = await parseBody(req, body);
  const res = await createTeam(user!.id, input.hackathonId, input);
  unwrapRule(res);
  return created({ teamId: (res as { teamId: string }).teamId });
});
