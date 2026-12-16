import { created, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { requestToJoin } from "@/lib/teams";

// POST /api/v1/teams/{id}/join-requests -- ask to join a listed team. 409 on a duplicate.
export const POST = route<{ id: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  unwrapRule(await requestToJoin(user!.id, teamId.data));
  return created({ requested: teamId.data });
});
