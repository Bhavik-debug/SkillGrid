import { ok, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { leaveTeam } from "@/lib/teams";

// POST /api/v1/teams/{id}/leave -- leave; the lead role passes to the earliest-joined member.
export const POST = route<{ id: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  unwrapRule(await leaveTeam(user!.id, teamId.data));
  return ok({ left: true });
});
