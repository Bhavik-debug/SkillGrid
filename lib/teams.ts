import { Prisma } from "@prisma/client";

import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { notify } from "@/lib/notifications";
import { can } from "@/lib/policy";
import { prisma } from "@/lib/prisma";
import { loadActor } from "@/lib/server/actor";
import { findSkillByText, isUniqueViolation } from "@/lib/skill-catalog";
import {
  canAccept,
  canInvite,
  canRemoveMember,
  canRequest,
  canCreateTeam,
  canEditListing,
  canTransferLead,
  hackathonPhase,
  inviteExpiry,
  isInviteExpired,
  nextLead,
  type HackathonPhase,
  type RuleResult,
} from "@/lib/team-rules";

// DB layer for teams and participation. The decisions live in lib/team-rules.ts;
// this module loads the facts, asks the rules, and writes inside transactions.
// Every function takes the acting user's id first; callers get it from auth().

export const MAX_LOOKING_FOR = 5;
const NAME_MIN = 2;
const NAME_MAX = 60;
const DESCRIPTION_MAX = 500;

const ALREADY_IN_TEAM = "You're already in a team for this hackathon.";
const NO_HACKATHON = "That hackathon doesn't exist.";
const NO_TEAM = "That team no longer exists.";
const ENDED = "This hackathon has ended.";

const fail = (error: string) => ({ ok: false as const, error });

type Tx = Prisma.TransactionClient;

const isOver = (endsAt: Date) => Date.now() >= endsAt.getTime();

/**
 * Locks the team row until the transaction ends, so membership changes to one team
 * (accept, leave) run one at a time. Returns null when the team is gone.
 */
async function lockTeam(tx: Tx, teamId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM teams WHERE id = ${teamId} FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      hackathonId: true,
      name: true,
      listed: true,
      hackathon: { select: { endsAt: true, teamSizeMax: true, slug: true, name: true } },
    },
  });
}

/** Display names by user id, for notification text. Never emails. */
async function namesOf(db: Tx | typeof prisma, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name ?? "A SkillGrid member"]));
}

/** Pending rows past their expiry are marked EXPIRED before anything checks "is one pending?". */
async function expireStaleFor(tx: Tx, where: Prisma.TeamInviteWhereInput, now: Date): Promise<void> {
  await tx.teamInvite.updateMany({
    where: { ...where, status: "PENDING", expiresAt: { lte: now } },
    data: { status: "EXPIRED", respondedAt: now },
  });
}

/** A PENDING row that has not passed its expiry. */
export function openInviteWhere(now = new Date()): Prisma.TeamInviteWhereInput {
  return { status: "PENDING", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

/** A skill the team wants: text or a slug, optionally with a priority (3 must have, 2 important, 1 nice). */
export type NeedInput = string | { slug: string; priority?: number };
export type RejectedNeed = { text: string; reason: "not in the skill catalog" | `over the limit of ${number}` };

/** Resolves what a team is looking for against the catalog and says which entries were left out, and why. */
export async function resolveNeeds(
  inputs: readonly NeedInput[],
): Promise<{ slugs: string[]; weights: Record<string, number>; rejected: RejectedNeed[] }> {
  const slugs: string[] = [];
  const weights: Record<string, number> = {};
  const rejected: RejectedNeed[] = [];
  for (const input of inputs) {
    const text = (typeof input === "string" ? input : input.slug).trim();
    if (!text) continue;
    const skill = await findSkillByText(text);
    if (!skill) rejected.push({ text, reason: "not in the skill catalog" });
    else if (slugs.includes(skill.slug)) continue;
    else if (slugs.length >= MAX_LOOKING_FOR) rejected.push({ text: skill.name, reason: `over the limit of ${MAX_LOOKING_FOR}` });
    else {
      slugs.push(skill.slug);
      const priority = typeof input === "string" ? undefined : input.priority;
      if (priority === 1 || priority === 3) weights[skill.slug] = priority;
    }
  }
  return { slugs, weights, rejected };
}

/** Trimmed description, null when blank, or an error when too long. */
function cleanDescription(text: string | undefined): { ok: true; value: string | null } | { ok: false; error: string } {
  const value = text?.trim() || null;
  if (value && value.length > DESCRIPTION_MAX) {
    return fail(`The description can be at most ${DESCRIPTION_MAX} characters.`);
  }
  return { ok: true, value };
}

/**
 * Creates a team with the user as its only member and lead. A team of one is fine:
 * with `listed` it shows in "Find a team" so others can ask to join.
 */
export async function createTeam(
  userId: string,
  hackathonId: string,
  input: { name: string; description?: string; lookingFor: readonly NeedInput[]; listed?: boolean },
): Promise<{ ok: true; teamId: string; rejected?: RejectedNeed[] } | { ok: false; error: string }> {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    return fail(`The team name must be ${NAME_MIN} to ${NAME_MAX} characters.`);
  }
  const cleaned = cleanDescription(input.description);
  if (!cleaned.ok) return cleaned;
  const description = cleaned.value;
  const listed = input.listed ?? false;
  const { slugs: lookingFor, weights: skillWeights, rejected } = await resolveNeeds(input.lookingFor);

  try {
    return await prisma.$transaction(async (tx) => {
      const hackathon = await tx.hackathon.findUnique({
        where: { id: hackathonId },
        select: { id: true, endsAt: true, visibility: true },
      });
      // Pending imports aren't shown to students yet, so nothing can be started in them.
      if (!hackathon || hackathon.visibility === "PENDING") return fail(NO_HACKATHON);
      const existing = await tx.teamMember.findUnique({
        where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
        select: { teamId: true },
      });
      const rule = canCreateTeam({ now: new Date(), endsAt: hackathon.endsAt, alreadyInTeam: existing !== null });
      if (!rule.ok) return rule;
      const clash = await tx.team.findFirst({
        where: { hackathonId: hackathon.id, name: { equals: name, mode: "insensitive" } },
        select: { id: true },
      });
      if (clash) return fail("A team with that name already exists in this hackathon.");

      const team = await tx.team.create({
        data: { hackathonId: hackathon.id, name, description, lookingFor, skillWeights, listed, createdById: userId },
        select: { id: true, hackathonId: true },
      });
      // hackathonId comes from the team row just written, never from the caller.
      await tx.teamMember.create({ data: { teamId: team.id, userId, hackathonId: team.hackathonId, role: "LEAD" } });
      await tx.participation.upsert({
        where: { hackathonId_userId: { hackathonId: team.hackathonId, userId } },
        create: { hackathonId: team.hackathonId, userId, lookingForTeam: false },
        update: { lookingForTeam: false },
      });
      // Requests and invites elsewhere in this hackathon can no longer be accepted.
      await tx.teamInvite.updateMany({
        where: { hackathonId: team.hackathonId, userId, status: "PENDING" },
        data: { status: "CANCELLED", respondedAt: new Date() },
      });
      await audit(tx, { actorId: userId, action: "team.created", entityType: "team", entityId: team.id, metadata: { name } });
      return { ok: true as const, teamId: team.id, ...(rejected.length ? { rejected } : {}) };
    });
  } catch (err) {
    // A concurrent create by the same user, or the same name, lost the race on a unique index.
    if (isUniqueViolation(err)) {
      const target = JSON.stringify((err as Prisma.PrismaClientKnownRequestError).meta?.target ?? "");
      return fail(target.includes("name") ? "A team with that name already exists in this hackathon." : ALREADY_IN_TEAM);
    }
    throw err;
  }
}

/**
 * The lead lists or unlists the team and says what it is looking for. The team row is locked
 * so a lead hand-over (leaveTeam) cannot happen between the lead check and the write.
 */
export async function setTeamListing(
  userId: string,
  teamId: string,
  input: { listed: boolean; description?: string; lookingFor: readonly NeedInput[] },
): Promise<{ ok: true; rejected?: RejectedNeed[] } | { ok: false; error: string }> {
  const cleaned = cleanDescription(input.description);
  if (!cleaned.ok) return cleaned;
  const { slugs: lookingFor, weights: skillWeights, rejected } = await resolveNeeds(input.lookingFor);
  return prisma.$transaction(async (tx) => {
    const team = await lockTeam(tx, teamId);
    if (!team) return fail(NO_TEAM);
    const rule = canEditListing({
      now: new Date(),
      endsAt: team.hackathon.endsAt,
      actorIsLead: await isLead(tx, team.id, userId),
    });
    if (!rule.ok) return rule;
    await tx.team.update({
      where: { id: team.id },
      data: { listed: input.listed, description: cleaned.value, lookingFor, skillWeights },
    });
    return { ok: true as const, ...(rejected.length ? { rejected } : {}) };
  });
}

export async function setLookingForTeam(userId: string, hackathonId: string, looking: boolean): Promise<RuleResult> {
  const hackathon = await prisma.hackathon.findUnique({
    where: { id: hackathonId },
    select: { id: true, endsAt: true, visibility: true },
  });
  if (!hackathon || hackathon.visibility === "PENDING") return fail(NO_HACKATHON);
  if (isOver(hackathon.endsAt)) return fail(ENDED);
  if (looking) {
    const member = await prisma.teamMember.findUnique({
      where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
      select: { teamId: true },
    });
    if (member) return fail(ALREADY_IN_TEAM);
  }
  await prisma.participation.upsert({
    where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
    create: { hackathonId: hackathon.id, userId, lookingForTeam: looking },
    update: { lookingForTeam: looking },
  });
  return { ok: true };
}

/**
 * Removes the user from the team. If the lead leaves, the earliest-joined remaining member
 * becomes lead; if the last member leaves, the team (and its invites) is deleted.
 * Refused once the hackathon has ended, so the team stays fixed for peer feedback.
 */
export async function leaveTeam(userId: string, teamId: string): Promise<RuleResult> {
  return prisma.$transaction(async (tx): Promise<RuleResult> => {
    const team = await lockTeam(tx, teamId);
    if (!team) return fail(NO_TEAM);
    if (isOver(team.hackathon.endsAt)) return fail(ENDED);
    const members = await tx.teamMember.findMany({
      where: { teamId },
      select: { userId: true, role: true, joinedAt: true },
    });
    if (!members.some((m) => m.userId === userId)) return fail("You're not in this team.");

    const lead = nextLead(members, userId);
    if (lead === null) {
      await tx.team.delete({ where: { id: teamId } });
      await audit(tx, { actorId: userId, action: "team.deleted", entityType: "team", entityId: teamId, metadata: { reason: "last member left" } });
      return { ok: true };
    }
    // Delete first: the one-lead-per-team index allows the promotion only once the old lead is gone.
    await tx.teamMember.delete({ where: { teamId_userId: { teamId, userId } } });
    const leadChanged = members.find((m) => m.userId === lead)?.role !== "LEAD";
    if (leadChanged) {
      await tx.teamMember.update({ where: { teamId_userId: { teamId, userId: lead } }, data: { role: "LEAD" } });
    }
    await audit(tx, { actorId: userId, action: "team.left", entityType: "team", entityId: teamId, metadata: { newLead: leadChanged ? lead : undefined } });

    const names = await namesOf(tx, [userId]);
    const link = `/hackathons/${team.hackathon.slug}`;
    for (const m of members) {
      if (m.userId === userId) continue;
      await notify(tx, {
        userId: m.userId,
        type: "TEAM_MEMBER_LEFT",
        title: `${names.get(userId)} left ${team.name}`,
        body: `${names.get(userId)} is no longer in ${team.name} for ${team.hackathon.name}.`,
        link,
      });
    }
    if (leadChanged) {
      await notify(tx, {
        userId: lead,
        type: "TEAM_LEAD_CHANGED",
        title: `You now lead ${team.name}`,
        body: `${names.get(userId)} left, so you are now the lead of ${team.name}. You answer join requests and send invites.`,
        link,
      });
    }
    return { ok: true };
  }).then(afterWrite);
}

/** Kicks the worker once a write that queued notifications has committed. */
function afterWrite<T extends RuleResult>(res: T): T {
  if (res.ok) kickWorker();
  return res;
}

/**
 * The lead hands the lead role to another member. Demote then promote, in
 * that order, inside one transaction with the team row locked: the partial
 * unique index allows at most one LEAD, and the lock stops a concurrent
 * leave/accept from observing a team with no lead.
 */
export async function transferLead(actorId: string, teamId: string, newLeadId: string): Promise<RuleResult> {
  return prisma
    .$transaction(async (tx) => {
      const team = await lockTeam(tx, teamId);
      if (!team) return fail(NO_TEAM);
      const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true, role: true } });
      const rule = canTransferLead({
        now: new Date(),
        endsAt: team.hackathon.endsAt,
        actorIsLead: members.some((m) => m.userId === actorId && m.role === "LEAD"),
        targetIsMember: members.some((m) => m.userId === newLeadId),
        targetIsSelf: newLeadId === actorId,
      });
      if (!rule.ok) return rule;
      await tx.teamMember.update({ where: { teamId_userId: { teamId, userId: actorId } }, data: { role: "MEMBER" } });
      await tx.teamMember.update({ where: { teamId_userId: { teamId, userId: newLeadId } }, data: { role: "LEAD" } });
      await audit(tx, { actorId, action: "team.lead_transferred", entityType: "team", entityId: teamId, metadata: { from: actorId, to: newLeadId } });
      const names = await namesOf(tx, [actorId]);
      await notify(tx, {
        userId: newLeadId,
        type: "TEAM_LEAD_CHANGED",
        title: `You now lead ${team.name}`,
        body: `${names.get(actorId)} handed you the lead of ${team.name}.`,
        link: `/hackathons/${team.hackathon.slug}`,
      });
      return { ok: true } as RuleResult;
    })
    .then(afterWrite);
}

/** The lead removes another member. Their open invites/requests elsewhere are untouched. */
export async function removeMember(actorId: string, teamId: string, targetId: string): Promise<RuleResult> {
  return prisma
    .$transaction(async (tx) => {
      const team = await lockTeam(tx, teamId);
      if (!team) return fail(NO_TEAM);
      const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true, role: true } });
      const rule = canRemoveMember({
        now: new Date(),
        endsAt: team.hackathon.endsAt,
        actorIsLead: members.some((m) => m.userId === actorId && m.role === "LEAD"),
        targetIsMember: members.some((m) => m.userId === targetId),
        targetIsSelf: targetId === actorId,
      });
      if (!rule.ok) return rule;
      await tx.teamMember.delete({ where: { teamId_userId: { teamId, userId: targetId } } });
      await audit(tx, { actorId, action: "team.member_removed", entityType: "team", entityId: teamId, metadata: { userId: targetId } });
      await notify(tx, {
        userId: targetId,
        type: "TEAM_MEMBER_REMOVED",
        title: `You were removed from ${team.name}`,
        body: `The lead of ${team.name} removed you from the team for ${team.hackathon.name}. You can join or start another team.`,
        link: `/hackathons/${team.hackathon.slug}`,
      });
      return { ok: true } as RuleResult;
    })
    .then(afterWrite);
}

/**
 * Accepts a PENDING invite or request inside the caller's transaction: rechecks the rules,
 * adds the joiner (invite.userId) as a MEMBER, marks the invite ACCEPTED, cancels the joiner's
 * other PENDING invites and requests in the hackathon, and sets lookingForTeam=false.
 *
 * It cannot know who the actor is: the caller (B.4) decides `actorMayRespond` and must check it.
 *
 * Race safety: the team row is locked with SELECT ... FOR UPDATE before the size is counted, so two
 * accepts for the last slot are serialized and the second sees the first's member. Use it in a
 * default (READ COMMITTED) transaction, where each statement after the lock sees committed rows.
 * The one-team-per-hackathon unique index is enforced with ON CONFLICT DO NOTHING: a thrown P2002
 * would abort the caller's whole Postgres transaction, so a conflict is reported as a RuleResult.
 */
export async function acceptInTransaction(tx: Tx, inviteId: string, actorMayRespond: boolean, actorId: string | null = null): Promise<RuleResult> {
  const first = await tx.teamInvite.findUnique({ where: { id: inviteId }, select: { teamId: true } });
  if (!first) return fail("That invite no longer exists.");
  const team = await lockTeam(tx, first.teamId);
  if (!team) return fail(NO_TEAM);

  // Re-read after the lock: another transaction may have answered it while we waited.
  const invite = await tx.teamInvite.findUnique({
    where: { id: inviteId },
    select: { userId: true, status: true, kind: true, createdById: true, expiresAt: true },
  });
  if (!invite) return fail("That invite no longer exists.");
  if (invite.status === "PENDING" && isInviteExpired(new Date(), invite.expiresAt)) {
    await tx.teamInvite.update({ where: { id: inviteId }, data: { status: "EXPIRED", respondedAt: new Date() } });
    return fail("This invite has expired.");
  }
  const [size, joinerRow] = await Promise.all([
    tx.teamMember.count({ where: { teamId: team.id } }),
    tx.teamMember.findUnique({
      where: { hackathonId_userId: { hackathonId: team.hackathonId, userId: invite.userId } },
      select: { teamId: true },
    }),
  ]);
  if (invite.status !== "PENDING") {
    // Usually cancelled because the joiner just joined another team; say that rather than "answered".
    return fail(joinerRow ? ALREADY_IN_TEAM : "This invite is no longer open.");
  }
  const rule = canAccept({
    now: new Date(),
    team: { size, max: team.hackathon.teamSizeMax, endsAt: team.hackathon.endsAt },
    joinerInTeam: joinerRow !== null,
    actorMayRespond,
  });
  if (!rule.ok) return rule;

  // hackathonId comes from the locked team row, never from the invite or the client.
  const inserted = await tx.$executeRaw`
    INSERT INTO team_members ("teamId", "userId", "hackathonId", "role", "joinedAt")
    VALUES (${team.id}, ${invite.userId}, ${team.hackathonId}, 'MEMBER'::"TeamRole", NOW() AT TIME ZONE 'UTC')
    ON CONFLICT DO NOTHING`;
  if (inserted === 0) return fail(ALREADY_IN_TEAM);

  const now = new Date();
  await tx.teamInvite.update({ where: { id: inviteId }, data: { status: "ACCEPTED", respondedAt: now } });
  await tx.teamInvite.updateMany({
    where: { hackathonId: team.hackathonId, userId: invite.userId, status: "PENDING", id: { not: inviteId } },
    data: { status: "CANCELLED", respondedAt: now },
  });
  await tx.participation.upsert({
    where: { hackathonId_userId: { hackathonId: team.hackathonId, userId: invite.userId } },
    create: { hackathonId: team.hackathonId, userId: invite.userId, lookingForTeam: false },
    update: { lookingForTeam: false },
  });

  await audit(tx, {
    actorId,
    action: invite.kind === "INVITE" ? "invite.accepted" : "request.accepted",
    entityType: "invite",
    entityId: inviteId,
    metadata: { teamId: team.id, joiner: invite.userId },
  });
  const names = await namesOf(tx, [invite.userId]);
  const joiner = names.get(invite.userId)!;
  const link = `/hackathons/${team.hackathon.slug}`;
  if (invite.kind === "REQUEST") {
    await notify(tx, {
      userId: invite.userId,
      type: "INVITE_ACCEPTED",
      title: `You're in ${team.name}`,
      body: `Your request to join ${team.name} for ${team.hackathon.name} was accepted.`,
      link,
      dedupeKey: `accepted:${inviteId}`,
    });
  }
  const others = await tx.teamMember.findMany({
    where: { teamId: team.id, userId: { not: invite.userId } },
    select: { userId: true },
  });
  for (const m of others) {
    await notify(tx, {
      userId: m.userId,
      type: invite.kind === "INVITE" && m.userId === invite.createdById ? "INVITE_ACCEPTED" : "TEAM_MEMBER_JOINED",
      title: `${joiner} joined ${team.name}`,
      body: `${joiner} is now a member of ${team.name} for ${team.hackathon.name}.`,
      link,
      dedupeKey: `joined:${inviteId}:${m.userId}`,
    });
  }
  return { ok: true };
}

const HACKATHON_SELECT = {
  id: true,
  slug: true,
  name: true,
  startsAt: true,
  endsAt: true,
  teamSizeMin: true,
  teamSizeMax: true,
  source: true,
  url: true,
  location: true,
} as const;

export type HackathonSummary = Prisma.HackathonGetPayload<{ select: typeof HACKATHON_SELECT }> & {
  phase: HackathonPhase;
};

/** Upcoming and running hackathons first (soonest start first), then ended ones (most recent first). */
export async function listHackathons(now = new Date()): Promise<HackathonSummary[]> {
  const rows = await prisma.hackathon.findMany({
    where: { visibility: "PUBLISHED" },
    select: HACKATHON_SELECT,
    orderBy: { startsAt: "asc" },
  });
  const withPhase = rows.map((h) => ({ ...h, phase: hackathonPhase(now, h.startsAt, h.endsAt) }));
  const open = withPhase.filter((h) => h.phase !== "ended");
  const ended = withPhase.filter((h) => h.phase === "ended").sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime());
  return [...open, ...ended];
}

export type TeamMemberView = { userId: string; name: string; image: string | null; role: "LEAD" | "MEMBER" };

const MEMBER_SELECT = {
  orderBy: { joinedAt: "asc" },
  select: { userId: true, role: true, user: { select: { name: true, image: true } } },
} as const satisfies Prisma.Team$membersArgs;

function toMemberView(m: {
  userId: string;
  role: "LEAD" | "MEMBER";
  user: { name: string | null; image: string | null };
}): TeamMemberView {
  return { userId: m.userId, name: m.user.name ?? "SkillGrid member", image: m.user.image, role: m.role };
}
export type HackathonView = {
  hackathon: Prisma.HackathonGetPayload<{ select: typeof HACKATHON_SELECT }>;
  myTeam: {
    id: string;
    name: string;
    role: "LEAD" | "MEMBER";
    description: string | null;
    lookingFor: string[];
    skillWeights: unknown; // { slug: 1|3 }, see weightsFromJson
    listed: boolean;
    members: TeamMemberView[];
    pendingRequests: number; // join requests waiting on the lead; 0 for members
  } | null;
  lookingForTeam: boolean;
  phase: HackathonPhase;
};

/** Everything the hackathon page needs for this user, or null when the slug is unknown. */
export async function getHackathonView(userId: string, slug: string): Promise<HackathonView | null> {
  // A HIDDEN hackathon stays reachable by link, so teams already in it keep their page.
  const hackathon = await prisma.hackathon.findFirst({
    where: { slug, visibility: { not: "PENDING" } },
    select: HACKATHON_SELECT,
  });
  if (!hackathon) return null;

  const [membership, participation] = await Promise.all([
    prisma.teamMember.findUnique({
      where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
      select: {
        role: true,
        team: {
          select: {
            id: true,
            name: true,
            description: true,
            lookingFor: true,
            skillWeights: true,
            listed: true,
            members: MEMBER_SELECT,
            _count: { select: { invites: { where: { kind: "REQUEST", ...openInviteWhere() } } } },
          },
        },
      },
    }),
    prisma.participation.findUnique({
      where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
      select: { lookingForTeam: true },
    }),
  ]);

  const myTeam = membership
    ? {
        id: membership.team.id,
        name: membership.team.name,
        role: membership.role,
        description: membership.team.description,
        lookingFor: membership.team.lookingFor,
        skillWeights: membership.team.skillWeights,
        listed: membership.team.listed,
        members: membership.team.members.map(toMemberView),
        pendingRequests: membership.role === "LEAD" ? membership.team._count.invites : 0,
      }
    : null;

  return {
    hackathon,
    myTeam,
    lookingForTeam: participation?.lookingForTeam ?? false,
    phase: hackathonPhase(new Date(), hackathon.startsAt, hackathon.endsAt),
  };
}

// ---------------------------------------------------------------------------
// Invitations and join requests (B.4)
//
// A TeamInvite row is always about the person who would join (`userId`).
//   INVITE:  the lead asked userId to join. Only userId accepts or declines.
//   REQUEST: userId asked to join.          Only the team's current lead accepts or declines.
// Only the creator (`createdById`) may cancel a PENDING row.

const NOT_OPEN = "This invite is no longer open.";
const NO_INVITE = "That invite no longer exists.";
const CANT_RESPOND = "You can't respond to this one.";

type Db = Tx | typeof prisma;
type InviteFacts = { kind: "INVITE" | "REQUEST"; userId: string; teamId: string; createdById: string };

async function isOnboarded(db: Db, userId: string): Promise<boolean> {
  const profile = await db.profile.findUnique({ where: { userId }, select: { onboardingCompletedAt: true } });
  return profile?.onboardingCompletedAt != null;
}

async function leadOf(db: Db, teamId: string): Promise<string | null> {
  return (await db.teamMember.findFirst({ where: { teamId, role: "LEAD" }, select: { userId: true } }))?.userId ?? null;
}

async function isLead(db: Db, teamId: string, userId: string): Promise<boolean> {
  return can(await loadActor(db, userId), "team.manage", { leadId: await leadOf(db, teamId), memberIds: [] }).ok;
}

/** INVITE: only the invitee may answer. REQUEST: only the team's current lead may answer. */
async function mayRespond(db: Db, invite: InviteFacts, actorId: string): Promise<boolean> {
  return can(await loadActor(db, actorId), "invite.answer", { ...invite, teamLeadId: await leadOf(db, invite.teamId) }).ok;
}

/** Any PENDING row for (team, user), of either kind. */
async function pendingFor(db: Db, teamId: string, userId: string): Promise<boolean> {
  const row = await db.teamInvite.findFirst({ where: { teamId, userId, ...openInviteWhere() }, select: { id: true } });
  return row !== null;
}

/**
 * The team's lead invites `targetId`. The team row is locked so two invites (or an invite and a
 * request) for the same person cannot both pass the "one pending row" check.
 */
export async function inviteToTeam(actorId: string, teamId: string, targetId: string): Promise<RuleResult> {
  return prisma.$transaction(async (tx) => {
    const team = await lockTeam(tx, teamId);
    if (!team) return fail(NO_TEAM);
    const now = new Date();
    const target = await loadActor(tx, targetId);
    if (!target || target.suspended) return fail("That person doesn't exist.");
    await expireStaleFor(tx, { teamId: team.id, userId: targetId }, now);
    const [size, actorIsLead, targetRow, pendingExists] = await Promise.all([
      tx.teamMember.count({ where: { teamId: team.id } }),
      isLead(tx, team.id, actorId),
      tx.teamMember.findUnique({
        where: { hackathonId_userId: { hackathonId: team.hackathonId, userId: targetId } },
        select: { teamId: true },
      }),
      pendingFor(tx, team.id, targetId),
    ]);
    const rule = canInvite({
      now: new Date(),
      team: { size, max: team.hackathon.teamSizeMax, endsAt: team.hackathon.endsAt },
      actorIsLead,
      targetInTeam: targetRow !== null,
      pendingExists,
      targetIsSelf: targetId === actorId,
    });
    if (!rule.ok) return rule;
    if (!target.onboarded) {
      return fail("You can only invite people who have finished setting up their profile.");
    }
    const created = await tx.teamInvite.create({
      data: {
        teamId: team.id,
        hackathonId: team.hackathonId,
        userId: targetId,
        kind: "INVITE",
        createdById: actorId,
        expiresAt: inviteExpiry(now, team.hackathon.endsAt),
      },
      select: { id: true },
    });
    await audit(tx, { actorId, action: "invite.created", entityType: "invite", entityId: created.id, metadata: { teamId: team.id, userId: targetId } });
    const names = await namesOf(tx, [actorId]);
    await notify(tx, {
      userId: targetId,
      type: "TEAM_INVITE",
      title: `${names.get(actorId)} invited you to ${team.name}`,
      body: `Join ${team.name} for ${team.hackathon.name}. The invite is open for ${Math.max(1, Math.round((inviteExpiry(now, team.hackathon.endsAt).getTime() - now.getTime()) / 86_400_000))} day(s).`,
      link: "/invites",
      dedupeKey: `invite:${created.id}`,
    });
    return { ok: true } as RuleResult;
  }).then(afterWrite);
}

/** The user asks to join the team. Locked for the same reason as inviteToTeam. */
export async function requestToJoin(userId: string, teamId: string): Promise<RuleResult> {
  return prisma.$transaction(async (tx) => {
    const team = await lockTeam(tx, teamId);
    if (!team) return fail(NO_TEAM);
    const now = new Date();
    await expireStaleFor(tx, { teamId: team.id, userId }, now);
    const [size, ownRow, pendingExists] = await Promise.all([
      tx.teamMember.count({ where: { teamId: team.id } }),
      tx.teamMember.findUnique({
        where: { hackathonId_userId: { hackathonId: team.hackathonId, userId } },
        select: { teamId: true },
      }),
      pendingFor(tx, team.id, userId),
    ]);
    const rule = canRequest({
      now: new Date(),
      team: { size, max: team.hackathon.teamSizeMax, endsAt: team.hackathon.endsAt },
      listed: team.listed,
      alreadyInTeam: ownRow !== null,
      pendingExists,
    });
    if (!rule.ok) return rule;
    if (!(await isOnboarded(tx, userId))) {
      return fail("Finish setting up your profile before asking to join a team.");
    }
    const created = await tx.teamInvite.create({
      data: {
        teamId: team.id,
        hackathonId: team.hackathonId,
        userId,
        kind: "REQUEST",
        createdById: userId,
        expiresAt: inviteExpiry(now, team.hackathon.endsAt),
      },
      select: { id: true },
    });
    await audit(tx, { actorId: userId, action: "request.created", entityType: "invite", entityId: created.id, metadata: { teamId: team.id } });
    const lead = await tx.teamMember.findFirst({ where: { teamId: team.id, role: "LEAD" }, select: { userId: true } });
    if (lead) {
      const names = await namesOf(tx, [userId]);
      await notify(tx, {
        userId: lead.userId,
        type: "JOIN_REQUEST",
        title: `${names.get(userId)} asked to join ${team.name}`,
        body: `Review the request on your invites page. Open seats are given on a first-accepted basis.`,
        link: "/invites",
        dedupeKey: `request:${created.id}`,
      });
    }
    return { ok: true } as RuleResult;
  }).then(afterWrite);
}

/**
 * Accepts as `actorId`. The team row is locked before the lead is read, so a lead hand-over
 * (leaveTeam takes the same lock) cannot change who may answer a REQUEST mid-accept.
 * acceptInTransaction takes the lock again (a no-op in the same transaction) and rechecks the rules.
 */
export async function acceptInvite(actorId: string, inviteId: string): Promise<RuleResult> {
  return prisma.$transaction(async (tx) => {
    const invite = await tx.teamInvite.findUnique({
      where: { id: inviteId },
      select: { kind: true, userId: true, teamId: true, createdById: true },
    });
    if (!invite) return fail(NO_INVITE);
    if (!(await lockTeam(tx, invite.teamId))) return fail(NO_TEAM);
    const actorMayRespond = await mayRespond(tx, invite, actorId);
    return acceptInTransaction(tx, inviteId, actorMayRespond, actorId);
  }).then(afterWrite);
}

export async function declineInvite(actorId: string, inviteId: string): Promise<RuleResult> {
  const invite = await prisma.teamInvite.findUnique({
    where: { id: inviteId },
    select: { kind: true, userId: true, teamId: true, createdById: true },
  });
  if (!invite) return fail(NO_INVITE);
  if (!(await mayRespond(prisma, invite, actorId))) return fail(CANT_RESPOND);
  return prisma
    .$transaction(async (tx) => {
      // Conditional update: if it was answered or cancelled meanwhile, nothing changes.
      const { count } = await tx.teamInvite.updateMany({
        where: { id: inviteId, status: "PENDING" },
        data: { status: "DECLINED", respondedAt: new Date() },
      });
      if (count !== 1) return fail(NOT_OPEN);
      const row = await tx.teamInvite.findUniqueOrThrow({
        where: { id: inviteId },
        select: { createdById: true, kind: true, team: { select: { name: true } } },
      });
      await audit(tx, { actorId, action: invite.kind === "INVITE" ? "invite.declined" : "request.declined", entityType: "invite", entityId: inviteId });
      await notify(tx, {
        userId: row.createdById,
        type: "INVITE_DECLINED",
        title: row.kind === "INVITE" ? `Your invite to ${row.team.name} was declined` : `Your request to join ${row.team.name} was declined`,
        body: row.kind === "INVITE" ? "You can invite someone else from Find teammates." : "You can ask another team, or start your own.",
        link: row.kind === "INVITE" ? "/dashboard/teammates" : "/dashboard/teams",
        dedupeKey: `declined:${inviteId}`,
      });
      return { ok: true } as RuleResult;
    })
    .then(afterWrite);
}

export async function cancelInvite(actorId: string, inviteId: string): Promise<RuleResult> {
  const invite = await prisma.teamInvite.findUnique({
    where: { id: inviteId },
    select: { createdById: true, kind: true, userId: true, teamId: true },
  });
  if (!invite) return fail(NO_INVITE);
  // The current lead may withdraw an invite an earlier lead sent.
  const facts = { ...invite, teamLeadId: await leadOf(prisma, invite.teamId) };
  if (!can(await loadActor(prisma, actorId), "invite.cancel", facts).ok) return fail("Only the person who sent this can cancel it.");
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.teamInvite.updateMany({
      where: { id: inviteId, status: "PENDING" },
      data: { status: "CANCELLED", respondedAt: new Date() },
    });
    if (count !== 1) return fail(NOT_OPEN);
    await audit(tx, { actorId, action: "invite.cancelled", entityType: "invite", entityId: inviteId });
    return { ok: true } as RuleResult;
  });
}

/**
 * Scheduled sweep: marks every PENDING row past its expiry as EXPIRED and
 * tells whoever sent it. Rows are claimed with SKIP LOCKED so two sweeps
 * (or a sweep and an accept holding a row) never fight over the same row.
 */
export async function expireInvites(now = new Date(), batch = 200): Promise<{ expired: number }> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; createdById: string; kind: "INVITE" | "REQUEST"; teamId: string }[]>`
      UPDATE team_invites SET status = 'EXPIRED', "respondedAt" = ${now}
      WHERE id IN (
        SELECT id FROM team_invites
        WHERE status = 'PENDING' AND "expiresAt" <= ${now}
        ORDER BY "expiresAt"
        LIMIT ${batch}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "createdById", kind, "teamId"`;
    if (rows.length === 0) return { expired: 0 };
    const teams = await tx.team.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.teamId))] } },
      select: { id: true, name: true },
    });
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    for (const r of rows) {
      const name = teamName.get(r.teamId) ?? "the team";
      await notify(tx, {
        userId: r.createdById,
        type: "INVITE_EXPIRED",
        title: r.kind === "INVITE" ? `Your invite to ${name} expired` : `Your request to join ${name} expired`,
        body: "It wasn't answered in time. You can send a new one.",
        link: "/invites",
        dedupeKey: `expired:${r.id}`,
      });
    }
    return { expired: rows.length };
  });
}

/** Slug of the hackathon a team belongs to, for revalidatePath. Null when the team is gone. */
export async function hackathonSlugForTeam(teamId: string): Promise<string | null> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { hackathon: { select: { slug: true } } } });
  return team?.hackathon.slug ?? null;
}

/** Slug of the hackathon an invite belongs to, for revalidatePath. Null when the invite is gone. */
export async function hackathonSlugForInvite(inviteId: string): Promise<string | null> {
  const invite = await prisma.teamInvite.findUnique({
    where: { id: inviteId },
    select: { hackathon: { select: { slug: true } } },
  });
  return invite?.hackathon.slug ?? null;
}

/** Things waiting on this user: INVITEs to them, plus REQUESTs to teams they lead. */
export async function countPendingForUser(userId: string): Promise<number> {
  return prisma.teamInvite.count({
    where: {
      AND: [openInviteWhere()],
      OR: [
        { kind: "INVITE", userId },
        { kind: "REQUEST", team: { members: { some: { userId, role: "LEAD" } } } },
      ],
    },
  });
}

/** Teams this user leads in hackathons that have not ended, for the "Invite to…" team choice. */
export async function myLeadTeams(userId: string): Promise<{ id: string; name: string; hackathonName: string }[]> {
  const rows = await prisma.teamMember.findMany({
    where: { userId, role: "LEAD", hackathon: { endsAt: { gt: new Date() } } },
    orderBy: { joinedAt: "asc" },
    select: { team: { select: { id: true, name: true } }, hackathon: { select: { name: true } } },
  });
  return rows.map((r) => ({ id: r.team.id, name: r.team.name, hackathonName: r.hackathon.name }));
}

/**
 * Open invites and requests between teams this user leads and other people, for the
 * teammate cards: one { teamId, userId } per PENDING row, either kind. Any pending row
 * blocks a new invite for that pair, so the card treats both kinds as "already invited".
 */
export async function pendingWithLeadTeams(userId: string): Promise<{ teamId: string; userId: string }[]> {
  return prisma.teamInvite.findMany({
    where: { ...openInviteWhere(), team: { members: { some: { userId, role: "LEAD" } } } },
    select: { teamId: true, userId: true },
  });
}

/**
 * What the team cards need about the viewer: the hackathons they already have a team in
 * (by slug), and their PENDING rows by team, split into requests they sent and invites to them.
 */
export async function joinStateForUser(
  userId: string,
): Promise<{ memberHackathonSlugs: string[]; requestedTeamIds: string[]; invitedTeamIds: string[] }> {
  const [memberships, pending] = await Promise.all([
    prisma.teamMember.findMany({ where: { userId }, select: { hackathon: { select: { slug: true } } } }),
    prisma.teamInvite.findMany({ where: { userId, ...openInviteWhere() }, select: { teamId: true, kind: true } }),
  ]);
  return {
    memberHackathonSlugs: memberships.map((m) => m.hackathon.slug),
    requestedTeamIds: pending.filter((p) => p.kind === "REQUEST").map((p) => p.teamId),
    invitedTeamIds: pending.filter((p) => p.kind === "INVITE").map((p) => p.teamId),
  };
}

export type InviteListRow = {
  id: string;
  kind: "INVITE" | "REQUEST";
  status: "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED" | "EXPIRED";
  expiresAt: Date | null;
  teamName: string;
  hackathonName: string;
  hackathonSlug: string;
  otherName: string; // a display name, never an email
};

const SENT_HISTORY = 20;
const FALLBACK_NAME = "SkillGrid member";

const INVITE_LIST_SELECT = {
  id: true,
  kind: true,
  status: true,
  expiresAt: true,
  createdById: true,
  user: { select: { name: true } },
  hackathon: { select: { name: true, slug: true } },
  team: {
    select: {
      name: true,
      members: { where: { role: "LEAD" }, select: { user: { select: { name: true } } } },
    },
  },
} satisfies Prisma.TeamInviteSelect;

type InviteListPayload = Prisma.TeamInviteGetPayload<{ select: typeof INVITE_LIST_SELECT }>;

function toListRow(i: InviteListPayload, otherName: string | null | undefined): InviteListRow {
  return {
    id: i.id,
    kind: i.kind,
    // A pending row past its expiry reads as expired even before the sweep marks it.
    status: i.status === "PENDING" && isInviteExpired(new Date(), i.expiresAt) ? "EXPIRED" : i.status,
    expiresAt: i.expiresAt,
    teamName: i.team.name,
    hackathonName: i.hackathon.name,
    hackathonSlug: i.hackathon.slug,
    otherName: otherName || FALLBACK_NAME,
  };
}

/**
 * Everything the /invites page shows for this user:
 * - `toMe`: pending INVITEs to the user (other person: whoever sent it)
 * - `toMyTeams`: pending REQUESTs to teams the user leads (other person: the requester)
 * - `sent`: invites and requests the user sent, pending first, then the latest answered ones
 *   (other person: the invitee for an INVITE, the team's current lead for a REQUEST)
 */
export async function listInvitesForUser(
  userId: string,
): Promise<{ toMe: InviteListRow[]; toMyTeams: InviteListRow[]; sent: InviteListRow[] }> {
  const [toMe, toMyTeams, sent] = await Promise.all([
    prisma.teamInvite.findMany({
      where: { ...openInviteWhere(), kind: "INVITE", userId },
      orderBy: { createdAt: "desc" },
      select: INVITE_LIST_SELECT,
    }),
    prisma.teamInvite.findMany({
      where: { ...openInviteWhere(), kind: "REQUEST", team: { members: { some: { userId, role: "LEAD" } } } },
      orderBy: { createdAt: "desc" },
      select: INVITE_LIST_SELECT,
    }),
    prisma.teamInvite.findMany({
      where: { createdById: userId },
      // PENDING is first in the enum, so pending rows come first, each group newest first.
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: SENT_HISTORY,
      select: INVITE_LIST_SELECT,
    }),
  ]);

  // The sender of an INVITE may have left the team since, so look senders up by id.
  const senderIds = [...new Set(toMe.map((i) => i.createdById))];
  const senders = await prisma.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, name: true } });
  const senderName = new Map(senders.map((u) => [u.id, u.name]));

  return {
    toMe: toMe.map((i) => toListRow(i, senderName.get(i.createdById))),
    toMyTeams: toMyTeams.map((i) => toListRow(i, i.user.name)),
    sent: sent.map((i) => toListRow(i, i.kind === "INVITE" ? i.user.name : i.team.members[0]?.user.name)),
  };
}

export type MyTeamRow = {
  id: string;
  name: string;
  description: string | null;
  lookingFor: string[]; // skill slugs
  skillWeights: unknown; // { slug: 1|3 }
  listed: boolean;
  role: "LEAD" | "MEMBER";
  members: TeamMemberView[];
  pendingRequests: number; // join requests waiting on the lead
  hackathon: { id: string; slug: string; name: string; teamSizeMax: number; phase: HackathonPhase };
};

/**
 * Every team this user is in, one per hackathon: teams of open hackathons first
 * (soonest end first), then ended ones (most recent first).
 */
export async function listMyTeams(userId: string, now = new Date()): Promise<MyTeamRow[]> {
  const rows = await prisma.teamMember.findMany({
    where: { userId },
    select: {
      role: true,
      hackathon: { select: { id: true, slug: true, name: true, startsAt: true, endsAt: true, teamSizeMax: true } },
      team: {
        select: {
          id: true,
          name: true,
          description: true,
          lookingFor: true,
          skillWeights: true,
          listed: true,
          members: MEMBER_SELECT,
          _count: { select: { invites: { where: { kind: "REQUEST", ...openInviteWhere() } } } },
        },
      },
    },
  });

  const mapped = rows.map((r) => ({
    endsAt: r.hackathon.endsAt,
    row: {
      id: r.team.id,
      name: r.team.name,
      description: r.team.description,
      lookingFor: r.team.lookingFor,
      skillWeights: r.team.skillWeights,
      listed: r.team.listed,
      role: r.role,
      members: r.team.members.map(toMemberView),
      pendingRequests: r.role === "LEAD" ? r.team._count.invites : 0,
      hackathon: {
        id: r.hackathon.id,
        slug: r.hackathon.slug,
        name: r.hackathon.name,
        teamSizeMax: r.hackathon.teamSizeMax,
        phase: hackathonPhase(now, r.hackathon.startsAt, r.hackathon.endsAt),
      },
    } satisfies MyTeamRow,
  }));
  const open = mapped.filter((m) => m.row.hackathon.phase !== "ended").sort((a, b) => +a.endsAt - +b.endsAt);
  const ended = mapped.filter((m) => m.row.hackathon.phase === "ended").sort((a, b) => +b.endsAt - +a.endsAt);
  return [...open, ...ended].map((m) => m.row);
}

/**
 * Published hackathons that have not ended where this user has no team yet, so they can start one.
 * Pending imports refuse new teams, and hidden ones are off the hackathon list, so neither is offered.
 */
export async function hackathonsWithoutTeam(userId: string): Promise<{ id: string; slug: string; name: string }[]> {
  return prisma.hackathon.findMany({
    where: { visibility: "PUBLISHED", endsAt: { gt: new Date() }, members: { none: { userId } } },
    orderBy: { startsAt: "asc" },
    select: { id: true, slug: true, name: true },
  });
}
