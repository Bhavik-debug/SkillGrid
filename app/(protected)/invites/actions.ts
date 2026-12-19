"use server";

import { revalidatePath } from "next/cache";

import { kickWorker } from "@/lib/jobs/kick";
import { id as idSchema } from "@/lib/server/schemas";
import { userAction } from "@/lib/server/user-action";
import type { RuleResult } from "@/lib/team-rules";
import {
  acceptInvite,
  cancelInvite,
  declineInvite,
  hackathonSlugForInvite,
  hackathonSlugForTeam,
  inviteToTeam,
  requestToJoin,
} from "@/lib/teams";

// Server actions for invitations and join requests, used by /invites and the discovery cards.
// The actor is always the session user; arguments only name the team, the invite, or (for an
// invite) the person being invited. Failures come back as { ok: false, error }.

async function run(
  name: string,
  ids: unknown[],
  slugOf: () => Promise<string | null>,
  work: (userId: string) => Promise<RuleResult>,
): Promise<RuleResult> {
  return userAction<RuleResult>(
    name,
    async (user) => {
      if (!ids.every((v) => idSchema.safeParse(v).success)) return { ok: false, error: "That invite isn't valid." };
      const res = await work(user.id);
      if (res.ok) {
        revalidatePath("/invites");
        const slug = await slugOf();
        if (slug) revalidatePath(`/hackathons/${slug}`);
        kickWorker();
      }
      return res;
    },
    { onboarded: true },
  );
}

export async function inviteToTeamAction(teamId: string, userId: string): Promise<RuleResult> {
  return run("invite.send", [teamId, userId], () => hackathonSlugForTeam(teamId), (me) => inviteToTeam(me, teamId, userId));
}

export async function requestToJoinAction(teamId: string): Promise<RuleResult> {
  return run("invite.request", [teamId], () => hackathonSlugForTeam(teamId), (me) => requestToJoin(me, teamId));
}

export async function respondToInviteAction(inviteId: string, accept: boolean): Promise<RuleResult> {
  return run(
    "invite.respond",
    [inviteId],
    () => hackathonSlugForInvite(inviteId),
    (me) => (accept === true ? acceptInvite(me, inviteId) : declineInvite(me, inviteId)),
  );
}

export async function cancelInviteAction(inviteId: string): Promise<RuleResult> {
  return run("invite.cancel", [inviteId], () => hackathonSlugForInvite(inviteId), (me) => cancelInvite(me, inviteId));
}
