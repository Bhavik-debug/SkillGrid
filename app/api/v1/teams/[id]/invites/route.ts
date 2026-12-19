import { userIdBody } from "@/lib/schemas/api";
import { created, parseBody, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { inviteToTeam } from "@/lib/teams";

// POST /api/v1/teams/{id}/invites {"userId": "..."} -- the lead invites someone. 409 on a duplicate.
export const POST = route<{ id: string }>({ access: "onboarded" }, async ({ req, params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  const { userId } = await parseBody(req, userIdBody);
  unwrapRule(await inviteToTeam(user!.id, teamId.data, userId));
  return created({ invited: userId });
});
