// Pure team rules. No DB or Prisma imports: callers load the facts and pass them in.
//
// When several rules fail at once, every check reports the first failure in this order:
// ended, then permission, then self/membership, then full, then pending.

export type RuleResult = { ok: true } | { ok: false; error: string };
export type TeamState = { size: number; max: number; endsAt: Date };

const OK: RuleResult = { ok: true };
const fail = (error: string): RuleResult => ({ ok: false, error });

const ENDED = "This hackathon has ended.";
const FULL = "This team is full.";
const ALREADY_IN_TEAM = "You're already in a team for this hackathon.";

function hasEnded(now: Date, endsAt: Date): boolean {
  return now.getTime() >= endsAt.getTime();
}

export function canCreateTeam(a: { now: Date; endsAt: Date; alreadyInTeam: boolean }): RuleResult {
  if (hasEnded(a.now, a.endsAt)) return fail(ENDED);
  if (a.alreadyInTeam) return fail(ALREADY_IN_TEAM);
  return OK;
}

export function canInvite(a: {
  now: Date;
  team: TeamState;
  actorIsLead: boolean;
  targetInTeam: boolean;
  pendingExists: boolean;
  targetIsSelf: boolean;
}): RuleResult {
  if (hasEnded(a.now, a.team.endsAt)) return fail(ENDED);
  if (!a.actorIsLead) return fail("Only the team lead can invite people.");
  if (a.targetIsSelf) return fail("You can't invite yourself.");
  if (a.targetInTeam) return fail("That person is already in a team for this hackathon.");
  if (a.team.size >= a.team.max) return fail(FULL);
  if (a.pendingExists) return fail("There is already a pending invite for that person.");
  return OK;
}

/** `listed` is false when the team has not put itself in "Find a team", so it takes no requests. */
export function canRequest(a: {
  now: Date;
  team: TeamState;
  listed: boolean;
  alreadyInTeam: boolean;
  pendingExists: boolean;
}): RuleResult {
  if (hasEnded(a.now, a.team.endsAt)) return fail(ENDED);
  if (!a.listed) return fail("This team isn't taking join requests.");
  if (a.alreadyInTeam) return fail(ALREADY_IN_TEAM);
  if (a.team.size >= a.team.max) return fail(FULL);
  if (a.pendingExists) return fail("You already have a pending request to this team.");
  return OK;
}

/** Listing a team, or changing what it is looking for, is the lead's call and stops when the hackathon ends. */
export function canEditListing(a: { now: Date; endsAt: Date; actorIsLead: boolean }): RuleResult {
  if (hasEnded(a.now, a.endsAt)) return fail(ENDED);
  if (!a.actorIsLead) return fail("Only the team lead can change the listing.");
  return OK;
}

/**
 * `actorMayRespond` is true for an INVITE when the actor is the invitee,
 * and for a REQUEST when the actor is the lead.
 */
export function canAccept(a: {
  now: Date;
  team: TeamState;
  joinerInTeam: boolean;
  actorMayRespond: boolean;
}): RuleResult {
  if (hasEnded(a.now, a.team.endsAt)) return fail(ENDED);
  if (!a.actorMayRespond) return fail("You can't respond to this one.");
  if (a.joinerInTeam) return fail(ALREADY_IN_TEAM);
  if (a.team.size >= a.team.max) return fail(FULL);
  return OK;
}

/**
 * Who leads the team after `leavingUserId` leaves: the current lead if someone else
 * is leaving, otherwise the earliest-joined remaining member. `null` when nobody remains.
 */
export function nextLead(
  members: readonly { userId: string; role: "LEAD" | "MEMBER"; joinedAt: Date }[],
  leavingUserId: string,
): string | null {
  const remaining = members.filter((m) => m.userId !== leavingUserId);
  if (remaining.length === 0) return null;
  const lead = remaining.find((m) => m.role === "LEAD");
  if (lead) return lead.userId;
  const earliest = [...remaining].sort((x, y) => x.joinedAt.getTime() - y.joinedAt.getTime())[0];
  return earliest.userId;
}

export type HackathonPhase = "upcoming" | "running" | "ended";

/** Where `now` falls against the hackathon window. `endsAt` itself counts as ended, as in the rules above. */
export function hackathonPhase(now: Date, startsAt: Date, endsAt: Date): HackathonPhase {
  if (hasEnded(now, endsAt)) return "ended";
  return now.getTime() < startsAt.getTime() ? "upcoming" : "running";
}

export const INVITE_TTL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** When a new invite/request stops being answerable: 7 days out, never after the hackathon ends. */
export function inviteExpiry(now: Date, hackathonEndsAt: Date): Date {
  return new Date(Math.min(now.getTime() + INVITE_TTL_DAYS * DAY_MS, hackathonEndsAt.getTime()));
}

/** Null expiry (rows from before expiry existed) never expires on its own. */
export function isInviteExpired(now: Date, expiresAt: Date | null): boolean {
  return expiresAt !== null && now.getTime() >= expiresAt.getTime();
}

export function canTransferLead(a: {
  now: Date;
  endsAt: Date;
  actorIsLead: boolean;
  targetIsMember: boolean;
  targetIsSelf: boolean;
}): RuleResult {
  if (hasEnded(a.now, a.endsAt)) return fail(ENDED);
  if (!a.actorIsLead) return fail("Only the team lead can hand over the lead.");
  if (a.targetIsSelf) return fail("You already lead this team.");
  if (!a.targetIsMember) return fail("That person isn't in this team.");
  return OK;
}

export function canRemoveMember(a: {
  now: Date;
  endsAt: Date;
  actorIsLead: boolean;
  targetIsMember: boolean;
  targetIsSelf: boolean;
}): RuleResult {
  if (hasEnded(a.now, a.endsAt)) return fail(ENDED);
  if (!a.actorIsLead) return fail("Only the team lead can remove members.");
  if (a.targetIsSelf) return fail("Use Leave team to leave your own team.");
  if (!a.targetIsMember) return fail("That person isn't in this team.");
  return OK;
}
