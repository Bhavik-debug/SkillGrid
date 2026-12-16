import { createTeamBody } from "@/lib/schemas/api";
import { created, ok, parseBody, route } from "@/lib/server/api";
import { unwrapRule } from "@/lib/server/errors";
import { createTeam, listMyTeams } from "@/lib/teams";

// GET /api/v1/teams -- the caller's teams, one per hackathon.
export const GET = route({ access: "onboarded" }, async ({ user }) => ok(await listMyTeams(user!.id)));

// POST /api/v1/teams -- create a team; the caller becomes its lead.
export const POST = route({ access: "onboarded" }, async ({ req, user }) => {
  const input = await parseBody(req, createTeamBody);
  const res = await createTeam(user!.id, input.hackathonId, input);
  unwrapRule(res);
  const { teamId, rejected } = res as Extract<typeof res, { ok: true }>;
  return created({ teamId, rejected: rejected ?? [] });
});
