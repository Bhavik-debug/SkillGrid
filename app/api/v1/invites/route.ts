import { ok, route } from "@/lib/server/api";
import { listInvitesForUser } from "@/lib/teams";

// GET /api/v1/invites -- invitations to the caller, requests to teams they lead, and what they sent.
export const GET = route({ access: "onboarded" }, async ({ user }) => ok(await listInvitesForUser(user!.id)));
