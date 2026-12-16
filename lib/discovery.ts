import { Prisma } from "@prisma/client";

import { PAGE_SIZE, headline, type TeamFilters, type TeammateFilters } from "@/lib/discovery-core";
import { prisma } from "@/lib/prisma";
import { findSkillNames } from "@/lib/skill-catalog";

export type TeammateCardData = {
  userId: string;
  name: string;
  image: string | null;
  headline: string;
  tags: string[];
  evidenceScore: number;
};

const TAG_COUNT = 3;

const include = {
  user: {
    select: {
      id: true,
      name: true,
      image: true,
      skillScores: {
        select: { score: true, skill: { select: { slug: true, name: true } } },
      },
    },
  },
} satisfies Prisma.ProfileInclude;

type Row = Prisma.ProfileGetPayload<{ include: typeof include }>;

function toCard(row: Row): TeammateCardData {
  const skills = row.user.skillScores
    .map((s) => ({ name: s.skill.name, score: s.score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    userId: row.userId,
    name: row.user.name ?? "SkillGrid member",
    image: row.user.image,
    headline: headline(skills),
    tags: skills.slice(0, TAG_COUNT).map((s) => s.name),
    evidenceScore: row.evidenceScore,
  };
}

/** Loads cards for `ids`, keeping the order the ranking query chose. */
async function cardsInOrder(ids: readonly string[]): Promise<Row[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.profile.findMany({ where: { userId: { in: [...ids] } }, include });
  const byId = new Map(rows.map((r) => [r.userId, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [r] : [];
  });
}

// Onboarded users other than the viewer, filtered by the parsed query.
// Unknown skill or hackathon slugs are dropped (not matched against) so a
// stale link shows the unfiltered list instead of an empty page.
//
// With skill filters, ranking (sum of the matched skills' scores) and
// paging happen in one SQL aggregate: the database returns exactly one page
// of ids instead of the app loading every match and sorting in memory.
export async function findTeammates(
  viewerId: string,
  f: TeammateFilters,
): Promise<{ items: TeammateCardData[]; hasMore: boolean }> {
  const page = Number.isFinite(f.page) ? Math.max(1, Math.floor(f.page)) : 1;

  const [knownSkills, hackathon] = await Promise.all([
    f.skills.length
      ? prisma.skill.findMany({ where: { slug: { in: f.skills } }, select: { id: true, slug: true } })
      : Promise.resolve([]),
    f.hackathon
      ? prisma.hackathon.findUnique({ where: { slug: f.hackathon }, select: { id: true, slug: true } })
      : Promise.resolve(null),
  ]);

  if (knownSkills.length === 0) {
    const where: Prisma.ProfileWhereInput = {
      onboardingCompletedAt: { not: null },
      userId: { not: viewerId },
      ...(f.interest ? { interestTags: { has: f.interest } } : {}),
      ...(f.availability ? { availability: f.availability } : {}),
      ...(hackathon
        ? { user: { participations: { some: { hackathonId: hackathon.id, lookingForTeam: true } } } }
        : {}),
    };
    const rows = await prisma.profile.findMany({
      where,
      include,
      orderBy: [{ evidenceScore: "desc" }, { user: { name: "asc" } }, { userId: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
    });
    return { items: rows.slice(0, PAGE_SIZE).map(toCard), hasMore: rows.length > PAGE_SIZE };
  }

  const skillIds = knownSkills.map((s) => s.id);
  const minScore = Math.max(1, Math.min(100, Math.floor(f.minScore ?? 0)));
  const ids = await prisma.$queryRaw<{ userId: string }[]>`
    SELECT p."userId"
    FROM profiles p
    JOIN users u ON u.id = p."userId"
    JOIN skill_scores ss ON ss."userId" = p."userId" AND ss."skillId" = ANY(${skillIds}) AND ss.score >= ${minScore}
    WHERE p."onboardingCompletedAt" IS NOT NULL
      AND p."userId" <> ${viewerId}
      ${f.interest ? Prisma.sql`AND ${f.interest} = ANY(p."interestTags")` : Prisma.empty}
      ${f.availability ? Prisma.sql`AND p.availability = ${f.availability}::"Availability"` : Prisma.empty}
      ${
        hackathon
          ? Prisma.sql`AND EXISTS (SELECT 1 FROM participations pa WHERE pa."userId" = p."userId"
                         AND pa."hackathonId" = ${hackathon.id} AND pa."lookingForTeam")`
          : Prisma.empty
      }
    GROUP BY p."userId", u.name
    HAVING COUNT(*) = ${skillIds.length}
    ORDER BY SUM(ss.score) DESC, u.name ASC NULLS LAST, p."userId" ASC
    LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`;

  const pageIds = ids.slice(0, PAGE_SIZE).map((r) => r.userId);
  return { items: (await cardsInOrder(pageIds)).map(toCard), hasMore: ids.length > PAGE_SIZE };
}

export type TeamCardData = {
  id: string;
  name: string;
  hackathonName: string;
  hackathonSlug: string;
  lookingFor: string[]; // skill display names, not slugs
  members: string[];
  openSlots: number;
};

// Listed teams of unended, published hackathons that still have a seat,
// newest first, never including a team the viewer belongs to. The seat
// check (member count vs the hackathon's teamSizeMax) can't be expressed in
// Prisma's filter API, so the page of ids comes from SQL and only that page
// is loaded -- previously every candidate team was loaded and filtered here.
export async function findOpenTeams(
  viewerId: string,
  f: TeamFilters,
): Promise<{ items: TeamCardData[]; hasMore: boolean }> {
  const page = Number.isFinite(f.page) ? Math.max(1, Math.floor(f.page)) : 1;

  const idRows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT t.id
    FROM teams t
    JOIN hackathons h ON h.id = t."hackathonId"
    WHERE t.listed
      AND h."endsAt" > NOW()
      AND h.visibility <> 'PENDING'
      ${f.hackathon ? Prisma.sql`AND h.slug = ${f.hackathon}` : Prisma.empty}
      ${f.skill ? Prisma.sql`AND ${f.skill} = ANY(t."lookingFor")` : Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m."teamId" = t.id AND m."userId" = ${viewerId})
      AND (SELECT COUNT(*) FROM team_members m WHERE m."teamId" = t.id) < h."teamSizeMax"
    ORDER BY t."createdAt" DESC, t.id ASC
    LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`;

  const pageIds = idRows.slice(0, PAGE_SIZE).map((r) => r.id);
  const rows = pageIds.length
    ? await prisma.team.findMany({
        where: { id: { in: pageIds } },
        select: {
          id: true,
          name: true,
          lookingFor: true,
          hackathon: { select: { name: true, slug: true, teamSizeMax: true } },
          members: { orderBy: { joinedAt: "asc" }, select: { user: { select: { name: true } } } },
          _count: { select: { members: true } },
        },
      })
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pageRows = pageIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));

  const names = await findSkillNames([...new Set(pageRows.flatMap((t) => t.lookingFor))]);

  return {
    items: pageRows.map((t) => ({
      id: t.id,
      name: t.name,
      hackathonName: t.hackathon.name,
      hackathonSlug: t.hackathon.slug,
      lookingFor: t.lookingFor.flatMap((slug) => {
        const name = names.get(slug);
        return name ? [name] : [];
      }),
      members: t.members.map((m) => m.user.name ?? "SkillGrid member"),
      openSlots: t.hackathon.teamSizeMax - t._count.members,
    })),
    hasMore: idRows.length > PAGE_SIZE,
  };
}

export type IdeaTeammate = TeammateCardData & { matchedSkills: string[] };

const IDEA_MATCH_LIMIT = 12;

// Onboarded users other than the viewer who hold at least one of `slugs`,
// ranked by how many of them they cover, then by the summed score on those
// skills. Unlike findTeammates (which needs every skill), this is for an
// idea's breakdown: no one person is expected to cover a whole project.
// Cards lead with the matched skills. Ranked and capped in SQL.
export async function findTeammatesForSkills(
  viewerId: string,
  slugs: readonly string[],
): Promise<IdeaTeammate[]> {
  if (slugs.length === 0) return [];
  const skills = await prisma.skill.findMany({ where: { slug: { in: [...slugs] } }, select: { id: true } });
  if (skills.length === 0) return [];
  const ids = await prisma.$queryRaw<{ userId: string }[]>`
    SELECT p."userId"
    FROM profiles p
    JOIN users u ON u.id = p."userId"
    JOIN skill_scores ss ON ss."userId" = p."userId" AND ss."skillId" = ANY(${skills.map((s) => s.id)}) AND ss.score > 0
    WHERE p."onboardingCompletedAt" IS NOT NULL AND p."userId" <> ${viewerId}
    GROUP BY p."userId", u.name
    ORDER BY COUNT(*) DESC, SUM(ss.score) DESC, u.name ASC NULLS LAST, p."userId" ASC
    LIMIT ${IDEA_MATCH_LIMIT}`;
  const rows = await cardsInOrder(ids.map((r) => r.userId));
  return rows.map((row) => {
    const matchedSkills = row.user.skillScores
      .filter((s) => slugs.includes(s.skill.slug))
      .sort((a, b) => b.score - a.score)
      .map((s) => s.skill.name);
    return { ...toCard(row), tags: matchedSkills.slice(0, TAG_COUNT + 1), matchedSkills };
  });
}
