import { userIdBody } from "@/lib/schemas/api";
import { ok, parseBody, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { transferLead } from "@/lib/teams";

// PUT /api/v1/teams/{id}/lead {"userId": "..."} -- the lead hands the lead role to a member.
export const PUT = route<{ id: string }>({ access: "onboarded" }, async ({ req, params, user }) => {
  const teamId = id.safeParse(params.id);
  if (!teamId.success) throw notFound("That team doesn't exist.");
  const { userId } = await parseBody(req, userIdBody);
  unwrapRule(await transferLead(user!.id, teamId.data, userId));
  return ok({ leadId: userId });
});
