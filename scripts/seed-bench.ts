// Bulk synthetic data for `npm run bench`, not for demos (use `npm run demo`):
//   DATABASE_URL=...skillgrid_bench npm run bench:seed [users=300] [hackathons=12]
// Scores are written directly, without evidence behind them. Only runs against
// a local database whose name contains "bench".

import { Prisma } from "@prisma/client";

import { prisma } from "../lib/prisma";
import { assertLocalDatabase } from "./local-db";

const USERS = Number(process.argv[2] ?? 300);
const HACKATHONS = Number(process.argv[3] ?? 12);
const DOMAIN = "bench.skillgrid.local";
const DAY = 86_400_000;

// mulberry32: a tiny seeded PRNG so every run produces the same data.
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(42);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];

const FIRST = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Isha", "Arjun", "Sara", "Vihaan", "Anaya", "Dev", "Tara", "Nikhil", "Riya", "Kunal", "Zoya"];
const LAST = ["Sharma", "Iyer", "Khan", "Patel", "Gupta", "Das", "Reddy", "Singh", "Nair", "Bose", "Mehta", "Rao"];
const AVAIL = ["WEEKDAYS", "WEEKENDS", "BOTH", "FLEXIBLE"] as const;

async function main() {
  const target = assertLocalDatabase();
  if (!target.includes("bench")) throw new Error(`Refusing: the database is "${target}", and this only writes to one whose name contains "bench".`);
  const catalog = await prisma.skill.findMany({ select: { id: true, slug: true }, orderBy: { slug: "asc" } });
  if (catalog.length === 0) throw new Error("Seed the skill catalog first: npm run db:seed:catalog");

  await prisma.hackathon.deleteMany({ where: { slug: { startsWith: "bench-" } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${DOMAIN}` } } });

  // Popular skills get picked far more often, like real profiles.
  const popular = catalog.filter((s) => ["react", "python", "javascript", "nodejs", "postgresql", "docker", "typescript", "java", "mongodb", "figma"].includes(s.slug));
  const started = Date.now();
  const userIds: string[] = [];
  for (let i = 0; i < USERS; i++) {
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    const user = await prisma.user.create({
      data: {
        email: `dev${i}@${DOMAIN}`,
        name,
        isDemo: true,
        profile: {
          create: {
            onboardingCompletedAt: new Date(),
            availability: pick(AVAIL),
            interestTags: [],
          },
        },
      },
      select: { id: true },
    });
    userIds.push(user.id);
    const n = 3 + Math.floor(rand() * 6);
    const chosen = new Map<string, { skillId: string; score: number; verified: boolean }>();
    while (chosen.size < n) {
      const s = rand() < 0.6 ? pick(popular) : pick(catalog);
      const verified = rand() < 0.35;
      const score = Math.min(100, Math.round((verified ? 40 : 8) + rand() * (verified ? 60 : 32)));
      chosen.set(s.id, { skillId: s.id, score, verified });
    }
    const rows = [...chosen.values()];
    await prisma.skillScore.createMany({ data: rows.map((r) => ({ userId: user.id, ...r })) });
    const top = rows.map((r) => r.score).sort((a, b) => b - a).slice(0, 5);
    await prisma.profile.update({
      where: { userId: user.id },
      data: { evidenceScore: Math.round(top.reduce((a, b) => a + b, 0) / 5), scoreUpdatedAt: new Date() },
    });
  }

  for (let h = 0; h < HACKATHONS; h++) {
    const start = Date.now() + (h - 4) * 5 * DAY;
    const hack = await prisma.hackathon.create({
      data: {
        slug: `bench-${h}`,
        name: `Bench Hackathon ${h + 1}`,
        startsAt: new Date(start),
        endsAt: new Date(start + 2 * DAY),
        teamSizeMax: 4,
        isDemo: true,
        location: h % 2 ? "Online" : "Bengaluru",
      },
    });
    // A third of users join each hackathon; every fourth participant leads a team.
    const participants = userIds.filter(() => rand() < 0.33);
    await prisma.participation.createMany({
      data: participants.map((userId) => ({ hackathonId: hack.id, userId, lookingForTeam: true })),
      skipDuplicates: true,
    });
    for (let t = 0; t * 4 < participants.length; t++) {
      const lead = participants[t * 4];
      const team = await prisma.team.create({
        data: {
          hackathonId: hack.id,
          name: `Team ${h}-${t}`,
          createdById: lead,
          listed: true,
          lookingFor: [pick(popular).slug, pick(popular).slug, pick(catalog).slug].filter((v, i, a) => a.indexOf(v) === i),
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, userId: lead, hackathonId: hack.id, role: "LEAD" } });
      await prisma.participation.update({ where: { hackathonId_userId: { hackathonId: hack.id, userId: lead } }, data: { lookingForTeam: false } });
    }
  }
  await prisma.$executeRaw(Prisma.sql`ANALYZE`);
  console.log(`Seeded ${USERS} users and ${HACKATHONS} hackathons in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
