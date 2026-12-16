import { ok, route } from "@/lib/server/api";
import { notFound, unwrapRule } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";
import { acceptInvite, cancelInvite, declineInvite } from "@/lib/teams";

const ACTIONS = { accept: acceptInvite, decline: declineInvite, cancel: cancelInvite } as const;

// POST /api/v1/invites/{id}/accept|decline|cancel
// accept/decline: the invitee (INVITE) or the team's current lead (REQUEST). cancel: the sender.
export const POST = route<{ id: string; action: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const inviteId = id.safeParse(params.id);
  const fn = ACTIONS[params.action as keyof typeof ACTIONS];
  if (!inviteId.success || !fn) throw notFound();
  unwrapRule(await fn(user!.id, inviteId.data));
  return ok({ id: inviteId.data, action: params.action });
});
