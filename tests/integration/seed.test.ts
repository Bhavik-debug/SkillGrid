import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { recommendForTeam, type TeamRecommendations } from "@/lib/team-formation";
import { removeDemo, seedDemo } from "@/prisma/seed-data/demo";
import { createUser, resetDb } from "./helpers";

// `npm run db:seed`, run twice, then used as the candidate pool for recommendations.

type Counts = Record<string, number>;
async function counts(): Promise<Counts> {
  const tables = await prisma.$queryRaw<{ t: string }[]>`
    SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations') ORDER BY 1`;
  const out: Counts = {};
  for (const { t } of tables) {
    const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}"`);
    out[t] = Number(n);
  }
  return out;
}

let first: Counts, second: Counts, real: { id: string };
beforeAll(async () => {
  await resetDb();
  real = await createUser({ onboarded: true });
  await seedDemo();
  first = await counts();
  await seedDemo();
  second = await counts();
}, 180_000);
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

describe("demo seed", () => {
  it("leaves identical counts in every table when run twice", () => {
    expect(second).toEqual(first);
  });

  it("creates an admin, 40 developers with mixed evidence, and everything marked as demo", async () => {
    expect(await prisma.user.count({ where: { isDemo: true, role: "ADMIN" } })).toBe(1);
    expect(await prisma.user.count({ where: { isDemo: true, role: "USER", profile: { onboardingCompletedAt: { not: null } } } })).toBe(40);
    const bySource = await prisma.skillEvidence.groupBy({ by: ["source"], where: { supersededAt: null }, _count: { _all: true } });
    expect(bySource.map((s) => s.source).sort()).toEqual(["GITHUB", "PEER", "RESUME", "SELF"]);
    expect(await prisma.user.count({ where: { isDemo: true, skillScores: { every: { selfOnly: true } }, profile: { isNot: null }, role: "USER" } })).toBeGreaterThan(0);
    expect(await prisma.user.findMany({ where: { isDemo: false } })).toEqual([expect.objectContaining({ id: real.id })]);
    for (const h of await prisma.hackathon.findMany()) expect(h, h.name).toMatchObject({ isDemo: true, name: expect.stringContaining("(demo)") });
    // Made-up GitHub evidence says so wherever it is shown.
    const github = await prisma.skillEvidence.findMany({ where: { source: "GITHUB", supersededAt: null } });
    expect(github.every((e) => (e.detail as { demo?: boolean }).demo === true)).toBe(true);
  });

  it("covers past, running and upcoming hackathons, full and open teams, pending answers and feedback", async () => {
    const now = new Date();
    const phase = async (where: object) => prisma.hackathon.count({ where });
    expect(await phase({ endsAt: { lt: now } })).toBeGreaterThanOrEqual(1);
    expect(await phase({ startsAt: { lte: now }, endsAt: { gt: now } })).toBeGreaterThanOrEqual(1);
    expect(await phase({ startsAt: { gt: now } })).toBeGreaterThanOrEqual(1);
    const sizes = (await prisma.team.findMany({ select: { _count: { select: { members: true } } } })).map((t) => t._count.members);
    expect(new Set(sizes).size).toBeGreaterThanOrEqual(3);
    expect(sizes).toContain(4);
    for (const kind of ["INVITE", "REQUEST"] as const) expect(await prisma.teamInvite.count({ where: { kind, status: "PENDING" } }), kind).toBeGreaterThan(0);
    expect(await prisma.skillRequest.count({ where: { status: "PENDING" } })).toBe(3);
    // Verified by teammates alone, without GitHub.
    const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM skill_scores s WHERE s.verified AND NOT EXISTS (
        SELECT 1 FROM skill_evidence e WHERE e."userId" = s."userId" AND e."skillId" = s."skillId" AND e.source = 'GITHUB' AND e."supersededAt" IS NULL)`;
    expect(Number(n)).toBeGreaterThan(0);
    expect(await prisma.job.count({ where: { status: { in: ["DEAD", "PENDING", "RUNNING"] } } })).toBe(0);
  });
});

describe("recommendations from the seeded pool", () => {
  const teamOf = async (name: string) => prisma.team.findFirstOrThrow({ where: { name }, include: { members: true, hackathon: true } });
  const leadOf = (t: { members: { userId: string; role: string }[] }) => t.members.find((m) => m.role === "LEAD")!.userId;
  const ids = (r: TeamRecommendations) => r.ranked.map((x) => [x.userId, x.score]);

  it("are the same every time, and leave out people who already have a team there", async () => {
    const t = await teamOf("Campus Compass");
    const runs = [await recommendForTeam(leadOf(t), t.id), await recommendForTeam(leadOf(t), t.id)];
    expect(ids(runs[0]).length).toBeGreaterThan(5);
    expect(runs[1]).toEqual(runs[0]);
    const taken = new Set((await prisma.teamMember.findMany({ where: { hackathonId: t.hackathonId } })).map((m) => m.userId));
    expect(runs[0].ranked.filter((x) => taken.has(x.userId))).toEqual([]);
    expect(runs[0].plan.picks.filter((x) => taken.has(x.userId))).toEqual([]);
  });

  it("use the lead's priorities", async () => {
    const t = await teamOf("Campus Compass");
    const r = await recommendForTeam(leadOf(t), t.id);
    expect(Object.fromEntries(r.requirements.map((q) => [q.slug, q.weight]))).toEqual({ postgresql: 3, python: 3, figma: 2, docker: 1 });
    const top = async (skills: [string, number][]) =>
      (await recommendForTeam(leadOf(t), t.id, { override: skills.map(([slug, weight]) => ({ slug, weight })) })).ranked[0].matched.map((m) => m.slug);
    expect(await top([["figma", 3], ["docker", 1]])).toContain("figma");
    expect(await top([["figma", 1], ["docker", 3]])).toContain("docker");
  });

  it("count a claim with no evidence for half, unless asked not to", async () => {
    const t = await teamOf("Campus Compass");
    const half = await recommendForTeam(leadOf(t), t.id);
    const full = await recommendForTeam(leadOf(t), t.id, { fullSelfCredit: true });
    expect([half.fullSelfCredit, full.fullSelfCredit]).toEqual([false, true]);
    const gain = (r: TeamRecommendations, id: string) => r.ranked.find((x) => x.userId === id)?.breakdown.gain;
    const claimers = await prisma.user.findMany({ where: { isDemo: true, skillScores: { some: {}, every: { selfOnly: true } } }, select: { id: true } });
    const both = claimers.map((c) => [gain(half, c.id), gain(full, c.id)]).filter(([h, f]) => h !== undefined && f !== undefined) as [number, number][];
    expect(both.length).toBeGreaterThan(0);
    for (const [h, f] of both) expect(h).toBeLessThan(f);
  });

  it("weigh free days and working hours", async () => {
    const t = await teamOf("Campus Compass");
    const lead = leadOf(t);
    const someone = (await recommendForTeam(lead, t.id)).ranked[0].userId;
    const at = async (data: object) => {
      await prisma.profile.update({ where: { userId: someone }, data });
      return (await recommendForTeam(lead, t.id)).ranked.find((x) => x.userId === someone)!.breakdown.availability;
    };
    const mine = await prisma.profile.findUniqueOrThrow({ where: { userId: lead } });
    const same = { availability: mine.availability, timeZone: mine.timeZone, preferredHours: mine.preferredHours };
    const aligned = await at(same);
    // The same evening hours, eleven time zones away.
    const away = await at({ ...same, timeZone: "America/Los_Angeles" });
    expect(away).toBeLessThan(aligned);
    await prisma.profile.update({ where: { userId: someone }, data: same });
  });

  it("show the exact optimum for small teams, never below the suggested plan", async () => {
    let checked = 0;
    for (const t of await prisma.team.findMany({ where: { hackathon: { endsAt: { gt: new Date() } } }, include: { members: true } })) {
      const r = await recommendForTeam(leadOf(t), t.id);
      if (r.team.openSlots === 0 || r.team.openSlots > 3 || r.requirements.length === 0) continue;
      expect(r.optimal, t.name).not.toBeNull();
      expect(r.optimal!.coverage, t.name).toBeGreaterThanOrEqual(r.plan.coverageAfter);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  });
});

describe("removing the demo", () => {
  it("deletes every demo row and leaves real people alone", async () => {
    await removeDemo();
    expect(await prisma.user.findMany({ select: { id: true } })).toEqual([{ id: real.id }]);
    const left = await counts();
    for (const t of ["hackathons", "teams", "team_invites", "peer_feedback", "resumes", "skill_evidence", "notifications", "skill_requests"]) expect(left[t], t).toBe(0);
  });
});
