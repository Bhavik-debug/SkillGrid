// DB side of the team formation engine (lib/team-formation-core.ts).
//
// Loads, in a fixed number of queries regardless of pool size:
//   1. the team, its hackathon and its "looking for" skills
//   2. the current members' availability and scores on those skills
//   3. the candidate pool -- one aggregate SQL query, pre-ranked and capped
//   4. the pool's scores on the required skills
//   5. pending invites/requests between the team and the pool

import { prisma } from "@/lib/prisma";
import { forbidden, notFound } from "@/lib/server/errors";
import {
  planTeam,
  rankCandidates,
  type Availability,
  type Candidate,
  type CandidateSkill,
  type Recommendation,
  type Requirement,
  type TeamPlan,
} from "@/lib/team-formation-core";
import { openInviteWhere } from "@/lib/teams";

/** Candidates considered per request. The SQL pre-ranks by summed matching score, so the cap drops the weakest. */
export const POOL_LIMIT = 200;
const DEFAULT_WEIGHT = 2;

export type RequirementInput = { slug: string; weight?: number };

export type TeamRecommendations = {
  team: { id: string; name: string; openSlots: number; hackathon: { slug: string; name: string } };
  requirements: Requirement[];
  ranked: (Recommendation & { pending: boolean })[];
  plan: TeamPlan;
  poolSize: number;
};

type PoolRow = {
  userId: string;
  name: string | null;
  availability: Availability | null;
  evidenceScore: number;
  looking: boolean;
};

/**
 * Ranked teammates for a team, plus a greedy plan for its open seats.
 * Only members of the team may ask. Requirements default to the team's
 * "looking for" skills; `override` replaces them (e.g. from an analysed idea).
 */
export async function recommendForTeam(
  viewerId: string,
  teamId: string,
  opts: { override?: readonly RequirementInput[]; limit?: number } = {},
): Promise<TeamRecommendations> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      name: true,
      lookingFor: true,
      hackathonId: true,
      hackathon: { select: { slug: true, name: true, teamSizeMax: true, endsAt: true } },
      members: { select: { userId: true, user: { select: { profile: { select: { availability: true } } } } } },
    },
  });
  if (!team) throw notFound("That team doesn't exist.");
  // Membership, not a client claim, decides access: no IDOR via a guessed team id.
  if (!team.members.some((m) => m.userId === viewerId)) throw forbidden("Only team members can see recommendations.");

  const inputs: RequirementInput[] =
    opts.override && opts.override.length > 0 ? [...opts.override] : team.lookingFor.map((slug) => ({ slug }));
  const skills = await prisma.skill.findMany({
    where: { slug: { in: inputs.map((i) => i.slug) } },
    select: { id: true, slug: true, name: true },
  });
  const bySlug = new Map(skills.map((s) => [s.slug, s]));
  const requirements: Requirement[] = inputs.flatMap((i) => {
    const s = bySlug.get(i.slug);
    return s ? [{ slug: s.slug, name: s.name, weight: i.weight ?? DEFAULT_WEIGHT }] : [];
  });
  const openSlots = Math.max(0, team.hackathon.teamSizeMax - team.members.length);
  const teamView = {
    id: team.id,
    name: team.name,
    openSlots,
    hackathon: { slug: team.hackathon.slug, name: team.hackathon.name },
  };

  if (requirements.length === 0) {
    return { team: teamView, requirements, ranked: [], plan: planTeam({ requirements, members: [] }, [], 0), poolSize: 0 };
  }

  const skillIds = requirements.map((r) => bySlug.get(r.slug)!.id);
  const slugById = new Map(skills.map((s) => [s.id, s.slug]));
  const memberIds = team.members.map((m) => m.userId);

  const pool = await prisma.$queryRaw<PoolRow[]>`
    SELECT p."userId", u.name, p.availability, p."evidenceScore",
           COALESCE(pa."lookingForTeam", false) AS looking
    FROM profiles p
    JOIN users u ON u.id = p."userId"
    JOIN skill_scores ss ON ss."userId" = p."userId" AND ss."skillId" = ANY(${skillIds}) AND ss.score > 0
    LEFT JOIN participations pa ON pa."userId" = p."userId" AND pa."hackathonId" = ${team.hackathonId}
    WHERE p."onboardingCompletedAt" IS NOT NULL
      AND NOT (p."userId" = ANY(${memberIds}))
      AND NOT EXISTS (
        SELECT 1 FROM team_members tm WHERE tm."userId" = p."userId" AND tm."hackathonId" = ${team.hackathonId})
    GROUP BY p."userId", u.name, p.availability, p."evidenceScore", pa."lookingForTeam"
    ORDER BY looking DESC, SUM(ss.score) DESC, p."userId"
    LIMIT ${POOL_LIMIT}`;

  const poolIds = pool.map((p) => p.userId);
  const [scoreRows, pending] = await Promise.all([
    prisma.skillScore.findMany({
      where: { userId: { in: [...poolIds, ...memberIds] }, skillId: { in: skillIds } },
      select: { userId: true, skillId: true, score: true, verified: true },
    }),
    poolIds.length
      ? prisma.teamInvite.findMany({
          where: { teamId: team.id, userId: { in: poolIds }, ...openInviteWhere() },
          select: { userId: true },
        })
      : Promise.resolve([]),
  ]);

  const skillsOf = new Map<string, CandidateSkill[]>();
  for (const r of scoreRows) {
    const list = skillsOf.get(r.userId) ?? [];
    list.push({ slug: slugById.get(r.skillId)!, score: r.score, verified: r.verified });
    skillsOf.set(r.userId, list);
  }

  const members = team.members.map((m) => ({
    availability: (m.user.profile?.availability ?? null) as Availability | null,
    skills: skillsOf.get(m.userId) ?? [],
  }));
  const candidates: Candidate[] = pool.map((p) => ({
    userId: p.userId,
    name: p.name ?? "SkillGrid member",
    availability: p.availability,
    evidenceScore: p.evidenceScore,
    lookingForTeam: p.looking,
    skills: skillsOf.get(p.userId) ?? [],
  }));

  const ctx = { requirements, members };
  const pendingIds = new Set(pending.map((p) => p.userId));
  const ranked = rankCandidates(ctx, candidates, Math.min(50, Math.max(1, opts.limit ?? 20))).map((r) => ({
    ...r,
    pending: pendingIds.has(r.userId),
  }));
  const plan = planTeam(
    ctx,
    candidates.filter((c) => !pendingIds.has(c.userId)),
    openSlots,
  );
  return { team: teamView, requirements, ranked, plan, poolSize: pool.length };
}
