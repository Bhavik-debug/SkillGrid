import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { enqueue } from "@/lib/jobs/queue";
import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";
import { explainUserScores, recomputeUserScores } from "@/lib/skill-score";
import { createUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function rate(userId: string, slug: string, level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED") {
  const s = await prisma.skill.findUniqueOrThrow({ where: { slug } });
  await prisma.userSkill.upsert({
    where: { userId_skillId: { userId, skillId: s.id } },
    create: { userId, skillId: s.id, level },
    update: { level },
  });
}

describe("score recompute", () => {
  it("serialises concurrent recomputes for one user (advisory lock) without errors or duplicates", async () => {
    const u = await createUser({ onboarded: true });
    await rate(u.id, "react", "ADVANCED");
    await rate(u.id, "python", "BEGINNER");
    const results = await Promise.all(Array.from({ length: 6 }, () => recomputeUserScores(u.id)));
    expect(new Set(results.map((r) => r.skills))).toEqual(new Set([2]));
    expect(await prisma.skillScore.count({ where: { userId: u.id } })).toBe(2);
  });

  it("appends history only when the score changes, and marks verified skills", async () => {
    const u = await createUser({ onboarded: true });
    await rate(u.id, "react", "ADVANCED");
    await recomputeUserScores(u.id);
    await recomputeUserScores(u.id);
    expect(await prisma.scoreHistory.count({ where: { userId: u.id } })).toBe(1);

    await prisma.evidenceRecord.create({
      data: { userId: u.id, source: "PEER_FEEDBACK", payload: { version: 1, verified: true, skills: [{ slug: "react", level: 4, raters: 2 }] } },
    });
    await recomputeUserScores(u.id, "PEER_FEEDBACK");
    expect(await prisma.scoreHistory.count({ where: { userId: u.id } })).toBe(2);
    expect((await prisma.skillScore.findFirstOrThrow({ where: { userId: u.id } })).verified).toBe(true);

    const x = await explainUserScores(u.id);
    expect(x.skills[0]).toMatchObject({ slug: "react", score: 35, status: "verified" });
    expect(x.history.map((h) => h.evidenceScore)).toEqual([2, 7]);
  });

  it("folds quick changes for one reason into one row, and drops the row when they cancel out", async () => {
    const u = await createUser({ onboarded: true });
    await rate(u.id, "react", "ADVANCED");
    await recomputeUserScores(u.id, "PEER_FEEDBACK");
    const go = async (level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED") => {
      for (const s of ["python", "go", "docker"]) await rate(u.id, s, level);
      await recomputeUserScores(u.id, "SELF_RATING_CHANGED");
    };
    await go("BEGINNER");
    await go("ADVANCED");
    const rows = await prisma.scoreHistory.findMany({ where: { userId: u.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => [r.reason, r.skillCount])).toEqual([["PEER_FEEDBACK", 1], ["SELF_RATING_CHANGED", 4]]);
    await prisma.userSkill.deleteMany({ where: { userId: u.id, skill: { slug: { not: "react" } } } });
    await recomputeUserScores(u.id, "SELF_RATING_CHANGED");
    expect(await prisma.scoreHistory.count({ where: { userId: u.id } })).toBe(1);
  });

  it("a queued recompute job runs through the worker", async () => {
    const u = await createUser({ onboarded: true });
    await rate(u.id, "react", "ADVANCED");
    await enqueue(prisma, "score.recompute", { userId: u.id }, { dedupeKey: `score:${u.id}` });
    await enqueue(prisma, "score.recompute", { userId: u.id }, { dedupeKey: `score:${u.id}` });
    expect(await drain()).toMatchObject({ claimed: 1, succeeded: 1 });
    expect(await prisma.skillScore.count({ where: { userId: u.id } })).toBe(1);
  });
});
