// Post-hackathon peer feedback. Rules and aggregation are pure
// (lib/peer-feedback-core.ts, lib/policy.ts); this is the database side.
//
// Who gave a rating is known to the database and to admins handling abuse,
// never to the person rated: they see averages and unsigned comments.

import { createHash } from "node:crypto";

import { audit } from "@/lib/audit";
import { notify } from "@/lib/notifications";
import {
  aggregatePeerEvidence,
  feedbackClosesAt,
  feedbackWindow,
  feedbackWindowDays,
  parseFeedbackInput,
  ratingToLevel,
  type FeedbackInput,
  type PeerRating,
} from "@/lib/peer-feedback-core";
import { can, type Actor } from "@/lib/policy";
import { prisma } from "@/lib/prisma";
import { AppError, conflict, forbidden, notFound } from "@/lib/server/errors";
import { recomputeUserScoresSafely } from "@/lib/skill-score";

/**
 * Rebuilds the user's single PEER_FEEDBACK EvidenceRecord from every
 * PeerFeedback row they have received, across all hackathons. Replace, not
 * append. No rows -> the record is just removed.
 */
export async function rebuildPeerEvidence(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Two teammates can submit at the same moment; without this, both would
    // read the ratings before either committed and leave two records.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('peer:' || ${userId}))`;
    const rows = await tx.peerFeedback.findMany({
      where: { toUserId: userId },
      select: { id: true, rating: true, fromUserId: true, formerRater: true, skill: { select: { slug: true } } },
    });
    const payload = aggregatePeerEvidence(
      rows.map((r) => ({ slug: r.skill.slug, rating: r.rating, raterKey: r.fromUserId ?? r.formerRater ?? r.id })),
    );
    await tx.evidenceRecord.deleteMany({ where: { userId, source: "PEER_FEEDBACK" } });
    if (payload.skills.length > 0) {
      await tx.evidenceRecord.create({ data: { userId, source: "PEER_FEEDBACK", payload } });
    }
  });
}

/** The skills a teammate can be rated on: everything on their profile, strongest first. */
async function ratableSkills(userId: string): Promise<{ id: string; slug: string; name: string }[]> {
  const [scored, listed] = await Promise.all([
    prisma.skillScore.findMany({
      where: { userId },
      orderBy: [{ score: "desc" }, { skillId: "asc" }],
      select: { skill: { select: { id: true, slug: true, name: true } } },
    }),
    prisma.userSkill.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { skill: { select: { id: true, slug: true, name: true } } } }),
  ]);
  return [...new Map([...scored, ...listed].map((r) => [r.skill.id, r.skill])).values()];
}

export type SubmitFeedback = FeedbackInput & { toUserId: string };

/**
 * Stores (or replaces) one person's feedback for one teammate in one
 * hackathon, then updates the teammate's evidence and scores. Team ids come
 * from the database, never from the caller.
 */
export async function submitFeedback(actor: Actor, hackathon: { slug: string } | { id: string }, input: SubmitFeedback): Promise<void> {
  const event = await prisma.hackathon.findUnique({ where: "slug" in hackathon ? { slug: hackathon.slug } : { id: hackathon.id }, select: { id: true, endsAt: true, name: true } });
  if (!event) throw notFound("Hackathon not found.");

  const members = await prisma.teamMember.findMany({
    where: { hackathonId: event.id, userId: { in: [actor.id, input.toUserId] } },
    select: { userId: true, teamId: true },
  });
  const teamOf = (id: string) => members.find((m) => m.userId === id)?.teamId ?? null;
  const teamId = teamOf(actor.id);
  const allowed = can(actor, "feedback.give", {
    targetId: input.toUserId,
    raterTeamId: teamId,
    targetTeamId: teamOf(input.toUserId),
    window: feedbackWindow(event.endsAt, new Date()),
  });
  if (!allowed.ok) throw forbidden(allowed.error);

  const skills = await ratableSkills(input.toUserId);
  const parsed = parseFeedbackInput(input, new Set(skills.map((s) => s.slug)));
  if (!parsed.ok) throw new AppError("VALIDATION_FAILED", parsed.error);
  const { ratings, comment } = parsed.value;
  const idBySlug = new Map(skills.map((s) => [s.slug, s.id]));

  const pair = { fromUserId: actor.id, toUserId: input.toUserId };
  await prisma.$transaction(async (tx) => {
    // Serialises this rater's submissions (a double click, two tabs) and
    // confirms they are still on the team.
    const locked = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM team_members WHERE "hackathonId" = ${event.id} AND "userId" = ${actor.id} AND "teamId" = ${teamId} FOR UPDATE`;
    if (locked.length === 0) throw conflict("Your team changed while you were rating. Reload the page and try again.");

    const keep = ratings.map((r) => idBySlug.get(r.slug)!);
    await tx.peerFeedback.deleteMany({ where: { hackathonId: event.id, ...pair, skillId: { notIn: keep } } });
    for (const r of ratings) {
      const skillId = idBySlug.get(r.slug)!;
      const values = { rating: r.rating, level: ratingToLevel(r.rating) };
      await tx.peerFeedback.upsert({
        where: { hackathonId_fromUserId_toUserId_skillId: { hackathonId: event.id, ...pair, skillId } },
        create: { hackathonId: event.id, teamId: teamId!, ...pair, skillId, ...values },
        update: values,
      });
    }

    const where = { teamId_fromUserId_toUserId: { teamId: teamId!, ...pair } };
    if (comment) {
      await tx.feedbackComment.upsert({
        where,
        create: { hackathonId: event.id, teamId: teamId!, ...pair, body: comment },
        update: { body: comment },
      });
    } else {
      await tx.feedbackComment.deleteMany({ where: { teamId: teamId!, ...pair } });
    }

    // Anonymous on purpose: it says feedback arrived, not who gave it. The key
    // is hashed because notifications are part of the recipient's data export.
    await notify(tx, {
      userId: input.toUserId,
      type: "PEER_FEEDBACK_RECEIVED",
      title: "A teammate gave you feedback",
      body: `New peer ratings from ${event.name} now count toward your skill scores.`,
      link: "/profile/feedback",
      dedupeKey: `feedback:${createHash("sha256").update(`${event.id}:${actor.id}:${input.toUserId}`).digest("hex").slice(0, 32)}`,
    });
  });

  await rebuildPeerEvidence(input.toUserId);
  await recomputeUserScoresSafely(input.toUserId, "PEER_FEEDBACK");
}

export type PendingFeedback = {
  hackathon: { slug: string; name: string; endsAt: Date };
  closesAt: Date;
  team: { id: string; name: string };
  teammates: { id: string; name: string; image: string | null; given: boolean }[];
};

/** Hackathons whose feedback window is open, with who is still waiting for this user's feedback. */
export async function listPendingFeedback(userId: string, now = new Date()): Promise<PendingFeedback[]> {
  const days = feedbackWindowDays();
  const memberships = await prisma.teamMember.findMany({
    where: { userId, hackathon: { endsAt: { lte: now, gt: new Date(now.getTime() - days * 86_400_000) } } },
    orderBy: { hackathon: { endsAt: "desc" } },
    select: {
      hackathon: { select: { id: true, slug: true, name: true, endsAt: true } },
      team: {
        select: {
          id: true,
          name: true,
          members: { where: { userId: { not: userId } }, orderBy: { joinedAt: "asc" }, select: { user: { select: { id: true, name: true, image: true } } } },
        },
      },
    },
  });
  const given = await prisma.peerFeedback.findMany({
    where: { fromUserId: userId, hackathonId: { in: memberships.map((m) => m.hackathon.id) } },
    distinct: ["hackathonId", "toUserId"],
    select: { hackathonId: true, toUserId: true },
  });
  const done = new Set(given.map((g) => `${g.hackathonId}:${g.toUserId}`));
  return memberships
    .filter((m) => m.team.members.length > 0)
    .map(({ hackathon, team }) => ({
      hackathon: { slug: hackathon.slug, name: hackathon.name, endsAt: hackathon.endsAt },
      closesAt: feedbackClosesAt(hackathon.endsAt, days),
      team: { id: team.id, name: team.name },
      teammates: team.members.map(({ user }) => ({
        id: user.id,
        name: user.name ?? "Teammate",
        image: user.image,
        given: done.has(`${hackathon.id}:${user.id}`),
      })),
    }));
}

export type FeedbackMate = {
  id: string;
  name: string;
  image: string | null;
  skills: { slug: string; name: string }[];
  /** Ratings and comment this rater already stored. */
  saved: Record<string, PeerRating>;
  comment: string;
};

/** Everything the feedback form needs for one team. */
export async function loadFeedbackForm(raterId: string, hackathonId: string, teamId: string): Promise<FeedbackMate[]> {
  const [mates, ratings, comments] = await Promise.all([
    prisma.teamMember.findMany({
      where: { teamId, userId: { not: raterId } },
      select: { user: { select: { id: true, name: true, image: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.peerFeedback.findMany({
      where: { hackathonId, fromUserId: raterId },
      select: { toUserId: true, rating: true, skill: { select: { slug: true } } },
    }),
    prisma.feedbackComment.findMany({ where: { teamId, fromUserId: raterId }, select: { toUserId: true, body: true } }),
  ]);
  return Promise.all(
    mates.map(async ({ user }) => {
      const mine = ratings.filter((r) => r.toUserId === user.id);
      const saved = Object.fromEntries(mine.map((r) => [r.skill.slug, r.rating as PeerRating]));
      const all = (await ratableSkills(user.id)).map(({ slug, name }) => ({ slug, name }));
      // Already-rated skills always stay visible, so saving can't silently drop them.
      const skills = [...all.slice(0, 20), ...all.slice(20).filter((s) => saved[s.slug])];
      return {
        id: user.id,
        name: user.name ?? "Teammate",
        image: user.image,
        skills,
        saved,
        comment: comments.find((c) => c.toUserId === user.id)?.body ?? "",
      };
    }),
  );
}

export type ReceivedFeedback = {
  skills: { slug: string; name: string; rating: number; raters: number; verified: boolean }[];
  comments: { id: string; body: string; hackathon: string; month: string }[];
};

/** Feedback a user has received, aggregated. Never includes rater identities or exact times. */
export async function getReceivedFeedback(userId: string): Promise<ReceivedFeedback> {
  const [rows, comments] = await Promise.all([
    prisma.peerFeedback.findMany({
      where: { toUserId: userId },
      select: { id: true, rating: true, fromUserId: true, formerRater: true, skill: { select: { slug: true, name: true } } },
    }),
    prisma.feedbackComment.findMany({
      where: { toUserId: userId, hiddenAt: null },
      select: { id: true, body: true, createdAt: true, hackathon: { select: { name: true } } },
    }),
  ]);
  const names = new Map(rows.map((r) => [r.skill.slug, r.skill.name]));
  const { skills } = aggregatePeerEvidence(
    rows.map((r) => ({ slug: r.skill.slug, rating: r.rating, raterKey: r.fromUserId ?? r.formerRater ?? r.id })),
  );
  return {
    skills: skills
      .map((s) => ({ slug: s.slug, name: names.get(s.slug)!, rating: s.rating, raters: s.raters, verified: s.raters >= 2 }))
      .sort((a, b) => b.raters - a.raters || b.rating - a.rating || a.name.localeCompare(b.name)),
    // Database ids start with the creation time, which would hint at who wrote
    // what. Hashed, they are stable keys that give an order unrelated to time.
    comments: comments
      .map((c) => ({
        id: createHash("sha256").update(c.id).digest("hex").slice(0, 16),
        body: c.body,
        hackathon: c.hackathon.name,
        month: c.createdAt.toISOString().slice(0, 7),
      }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

// ---------------------------------------------------------------------------
// Moderation
// ---------------------------------------------------------------------------

export async function listFeedbackComments(actor: Actor, take = 100) {
  const allowed = can(actor, "feedback.viewRaters", undefined);
  if (!allowed.ok) throw forbidden(allowed.error);
  return prisma.feedbackComment.findMany({
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      body: true,
      hiddenAt: true,
      createdAt: true,
      hackathon: { select: { name: true, slug: true } },
      from: { select: { id: true, name: true, email: true } },
      to: { select: { id: true, name: true, email: true } },
    },
  });
}

export async function setCommentHidden(actor: Actor, commentId: string, hidden: boolean): Promise<void> {
  const allowed = can(actor, "admin.access", undefined);
  if (!allowed.ok) throw forbidden(allowed.error);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.feedbackComment.updateMany({ where: { id: commentId }, data: { hiddenAt: hidden ? new Date() : null } });
    if (count === 0) throw notFound("That comment no longer exists.");
    await audit(tx, { actorId: actor.id, action: hidden ? "feedback.comment_hidden" : "feedback.comment_shown", entityType: "feedback", entityId: commentId });
  });
}
