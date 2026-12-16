// Developer profiles: what other members see, and what their owner edits.
// The public view deliberately excludes email, resume files, GitHub
// usernames and evidence payloads: only what a teammate needs to judge fit.

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { can, type Actor } from "@/lib/policy";
import type { ProfilePatch } from "@/lib/schemas/domain";
import { safeHref } from "@/lib/schemas/url";
import { cached, invalidate } from "@/lib/server/cache";
import { forbidden, notFound } from "@/lib/server/errors";

export type PublicEvidence = {
  resume: number;
  github: number;
  peers: number;
  /** Set when their resume doesn't name this skill, only one that requires it: that skill's name. */
  impliedBy: string | null;
};

export type PublicProfile = {
  id: string;
  name: string;
  image: string | null;
  bio: string | null;
  evidenceScore: number;
  availability: string | null;
  timeZone: string | null;
  preferredHours: string[];
  interests: string[];
  projectLinks: string[];
  skills: {
    slug: string;
    name: string;
    category: string;
    score: number;
    verified: boolean;
    /** Nothing but their own rating behind it. */
    selfOnly: boolean;
    /** How many pieces of evidence each source contributes. Counts only, never the evidence itself. */
    evidence: PublicEvidence;
  }[];
  hackathonsJoined: number;
  /** A seeded example account, not a real person. */
  isDemo: boolean;
};

const NO_EVIDENCE: PublicEvidence = { resume: 0, github: 0, peers: 0, impliedBy: null };
const TTL_MS = 5 * 60_000;
const COUNTED = { RESUME: "resume", GITHUB: "github", PEER: "peers" } as const;

/** Null for unknown, suspended or not-yet-onboarded users (their profile isn't public). */
export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  // Keyed by the profile owner and invalidated whenever their scores or
  // profile change, so an edit is visible on the next read.
  return cached(`profile:${userId}`, "public", TTL_MS, async () => {
    const [user, ledger, implied] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          image: true,
          isDemo: true,
          suspendedAt: true,
          profile: true,
          skillScores: {
            orderBy: [{ score: "desc" }, { skillId: "asc" }],
            select: { skillId: true, score: true, verified: true, selfOnly: true, skill: { select: { slug: true, name: true, category: true } } },
          },
          _count: { select: { teamMemberships: true } },
        },
      }),
      prisma.skillEvidence.groupBy({
        by: ["skillId", "source"],
        where: { userId, supersededAt: null, source: { not: "SELF" } },
        _count: { _all: true },
      }),
      // The skill that implies it is public (it is on the same list). The resume line is not.
      prisma.$queryRaw<{ skillId: string; name: string }[]>`
        SELECT e."skillId", s.name FROM skill_evidence e JOIN skills s ON s.slug = e.detail->>'impliedBy'
        WHERE e."userId" = ${userId} AND e.source = 'RESUME' AND e."supersededAt" IS NULL`,
    ]);
    if (!user?.profile?.onboardingCompletedAt || user.suspendedAt) return null;
    const p = user.profile;
    const counts = new Map<string, PublicEvidence>();
    for (const row of ledger) {
      if (row.source === "SELF") continue;
      const c = counts.get(row.skillId) ?? { ...NO_EVIDENCE };
      c[COUNTED[row.source]] = row._count._all;
      counts.set(row.skillId, c);
    }
    for (const row of implied) {
      const c = counts.get(row.skillId);
      if (c) c.impliedBy = row.name;
    }
    return {
      id: user.id,
      name: user.name ?? "SkillGrid member",
      image: user.image,
      bio: p.bio,
      evidenceScore: p.evidenceScore,
      availability: p.availability,
      timeZone: p.timeZone,
      preferredHours: p.preferredHours,
      interests: p.interestTags,
      projectLinks: p.projectLinks.flatMap((l) => safeHref(l) ?? []),
      skills: user.skillScores.map((s) => ({
        ...s.skill,
        score: s.score,
        verified: s.verified,
        selfOnly: s.selfOnly,
        evidence: counts.get(s.skillId) ?? { ...NO_EVIDENCE },
      })),
      hackathonsJoined: user._count.teamMemberships,
      isDemo: user.isDemo,
    };
  });
}

const OWN_SELECT = {
  bio: true,
  interestTags: true,
  availability: true,
  timeZone: true,
  preferredHours: true,
  projectLinks: true,
} as const satisfies Prisma.ProfileSelect;

export type OwnProfile = Prisma.ProfileGetPayload<{ select: typeof OWN_SELECT }>;

export async function getOwnProfile(userId: string): Promise<OwnProfile> {
  const profile = await prisma.profile.findUnique({ where: { userId }, select: OWN_SELECT });
  if (!profile) throw notFound("Finish setting up your profile first.");
  return profile;
}

/** Changes the given fields and leaves the rest alone. `patch` has been through profilePatch. */
export async function updateProfile(actor: Actor, patch: ProfilePatch): Promise<OwnProfile> {
  const allowed = can(actor, "profile.editOwn", { ownerId: actor.id });
  if (!allowed.ok) throw forbidden(allowed.error);
  await getOwnProfile(actor.id);
  const updated = await prisma.profile.update({ where: { userId: actor.id }, data: patch, select: OWN_SELECT });
  await invalidate(`profile:${actor.id}`);
  return updated;
}

const TOUCH_EVERY_MS = 60 * 60_000;

/** Keeps "recently active" roughly right at one write per user per hour. */
export async function touchLastActive(userId: string, now = new Date()): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(now.getTime() - TOUCH_EVERY_MS) } }] },
    data: { lastActiveAt: now },
  });
}
