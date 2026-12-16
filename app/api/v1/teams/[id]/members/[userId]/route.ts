import { ok, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { removeMember } from "@/lib/teams";

// DELETE /api/v1/teams/{id}/members/{userId} -- the lead removes a member.
export const DELETE = route<{ id: string; userId: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const teamId = id.safeParse(params.id);
  const target = id.safeParse(params.userId);
  if (!teamId.success || !target.success) throw notFound("That team member doesn't exist.");
  unwrapRule(await removeMember(user!.id, teamId.data, target.data));
  return ok({ removed: target.data });
});
