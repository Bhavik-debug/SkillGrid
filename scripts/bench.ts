// Measures the hot read paths against whatever DATABASE_URL points at
// (seed it with scripts/seed-demo.ts first). Prints p50/p95 over N runs and
// the Postgres plan for the discovery query. Numbers are environment-specific:
// rerun on your own hardware rather than quoting these as absolutes.
//
//   DATABASE_URL=... npx tsx scripts/bench.ts [runs=30]

import { findOpenTeams, findTeammates } from "../lib/discovery";
import { searchHackathons } from "../lib/hackathon-query";
import { prisma } from "../lib/prisma";
import { invalidate } from "../lib/server/cache";
import { recommendForTeam } from "../lib/team-formation";

const RUNS = Number(process.argv[2] ?? 30);

async function time(label: string, fn: () => Promise<unknown>) {
  const samples: number[] = [];
  await fn(); // warm-up (connection, plan cache)
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    await fn();
    samples.push(performance.now() - t);
  }
  samples.sort((a, b) => a - b);
  const q = (p: number) => samples[Math.min(samples.length - 1, Math.floor(p * samples.length))].toFixed(1);
  console.log(`${label.padEnd(52)} p50 ${q(0.5).padStart(7)} ms   p95 ${q(0.95).padStart(7)} ms`);
}

async function main() {
  const [users, scores, teams] = await Promise.all([prisma.profile.count(), prisma.skillScore.count(), prisma.team.count()]);
  console.log(`Dataset: ${users} profiles, ${scores} skill scores, ${teams} teams; ${RUNS} runs each\n`);

  const viewer = (await prisma.profile.findFirstOrThrow({ select: { userId: true } })).userId;
  const team = await prisma.team.findFirstOrThrow({ where: { hackathon: { endsAt: { gt: new Date() } } }, select: { id: true, members: { select: { userId: true } } } });
  const lead = team.members[0].userId;

  const base = { interest: null, availability: null, hackathon: null, minScore: 0, page: 1 } as const;
  await time("discovery: no filter (page 1)", () => findTeammates(viewer, { ...base, skills: [] }));
  await time("discovery: 1 skill, ranked in SQL", () => findTeammates(viewer, { ...base, skills: ["react"] }));
  // Baseline: the pre-refactor implementation loaded every matching profile
  // with all its scores and ranked/paged in JavaScript.
  await time("discovery: 1 skill, legacy load-all + JS sort", async () => {
    const rows = await prisma.profile.findMany({
      where: { onboardingCompletedAt: { not: null }, userId: { not: viewer }, user: { AND: [{ skillScores: { some: { skill: { slug: "react" } } } }] } },
      include: { user: { select: { id: true, name: true, image: true, skillScores: { select: { score: true, skill: { select: { slug: true, name: true } } } } } } },
    });
    return rows
      .map((row) => ({ row, m: row.user.skillScores.filter((x) => x.skill.slug === "react").reduce((a, x) => a + x.score, 0) }))
      .sort((a, b) => b.m - a.m)
      .slice(0, 24);
  });
  await time("discovery: 2 skills + minScore 40", () => findTeammates(viewer, { ...base, skills: ["react", "postgresql"], minScore: 40 }));
  await time("discovery: 2 skills, page 5", () => findTeammates(viewer, { ...base, skills: ["python"], page: 5 }));
  await time("open teams (seat check in SQL)", () => findOpenTeams(viewer, { hackathon: null, skill: null, page: 1 }));
  await time("recommendations (pool ≤200 + greedy plan)", () => recommendForTeam(lead, team.id));
  await time("hackathon list, cache cold", async () => {
    await invalidate("hackathons");
    return searchHackathons({ status: "all" });
  });
  await time("hackathon list, cache warm", () => searchHackathons({ status: "all" }));

  const react = await prisma.skill.findUniqueOrThrow({ where: { slug: "react" }, select: { id: true } });
  const plan = await prisma.$queryRawUnsafe<{ "QUERY PLAN": string }[]>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
     SELECT p."userId" FROM profiles p JOIN users u ON u.id = p."userId"
     JOIN skill_scores ss ON ss."userId" = p."userId" AND ss."skillId" = ANY($1) AND ss.score >= 1
     WHERE p."onboardingCompletedAt" IS NOT NULL AND p."userId" <> $2
     GROUP BY p."userId", u.name HAVING COUNT(*) = 1
     ORDER BY SUM(ss.score) DESC, u.name, p."userId" LIMIT 25`,
    [react.id],
    viewer,
  );
  console.log("\nPlan for discovery (1 skill):");
  for (const row of plan) console.log("  " + row["QUERY PLAN"]);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit();
  });
