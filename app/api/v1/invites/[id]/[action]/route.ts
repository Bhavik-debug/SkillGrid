import { inviteAction } from "@/lib/schemas/api";
import { ok, route } from "@/lib/server/api";
import { AppError, notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { acceptInvite, cancelInvite, declineInvite } from "@/lib/teams";

const ACTIONS = { accept: acceptInvite, decline: declineInvite, cancel: cancelInvite } as const;

// POST /api/v1/invites/{id}/accept|decline|cancel
// accept/decline: the invitee (INVITE) or the team's current lead (REQUEST). cancel: the sender.
export const POST = route<{ id: string; action: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const action = inviteAction.safeParse(params.action);
  if (!action.success) throw new AppError("VALIDATION_FAILED", "Unknown action. Use accept, decline or cancel.");
  const inviteId = id.safeParse(params.id);
  if (!inviteId.success) throw notFound("That invite no longer exists.");
  unwrapRule(await ACTIONS[action.data](user!.id, inviteId.data));
  return ok({ id: inviteId.data, action: action.data });
});
