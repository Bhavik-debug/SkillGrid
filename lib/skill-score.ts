import { findActiveResumePayload, findGithubPayload, findPeerPayload } from "@/lib/evidence";
import { enqueue, type Db } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { logger } from "@/lib/server/logger";
import { githubSkillsFromPayload, peerSkillsFromPayload, resumeSkillsFromPayload } from "@/lib/skill-grid";
import {
  collectEvidence,
  explainSkillScore,
  profileScore,
  skillScore,
  verificationStatus,
  type SkillEvidence,
  type SkillScoreExplanation,
} from "@/lib/skill-score-core";
import { getUserSkills } from "@/lib/user-skills";

type ComputedScores = {
  rows: { skillId: string; score: number; verified: boolean }[];
  evidenceScore: number;
  verifiedCount: number;
};

async function loadEvidence(userId: string): Promise<SkillEvidence[]> {
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { activeResumeId: true } });
  const [userSkills, resumePayload, githubPayload, peerPayload] = await Promise.all([
    getUserSkills(userId),
    findActiveResumePayload(userId, profile?.activeResumeId ?? null),
    findGithubPayload(userId),
    findPeerPayload(userId),
  ]);
  return collectEvidence({
    userSkills,
    resumeSkills: resumeSkillsFromPayload(resumePayload),
    githubSkills: githubSkillsFromPayload(githubPayload),
    peerSkills: peerSkillsFromPayload(peerPayload),
  });
}

/** Computes, without storing, a user's skill scores from their current evidence. */
export async function computeUserScores(userId: string): Promise<ComputedScores> {
  const evidence = await loadEvidence(userId);
  const catalog = await prisma.skill.findMany({
    where: { slug: { in: evidence.map((e) => e.slug) } },
    select: { id: true, slug: true },
  });
  const idBySlug = new Map(catalog.map((s) => [s.slug, s.id]));

  const known = evidence.filter((e) => idBySlug.has(e.slug));
  const rows = known
    .map((e) => ({ skillId: idBySlug.get(e.slug)!, score: skillScore(e), verified: verificationStatus(e) === "verified" }))
    .filter((r) => r.score > 0);
  return {
    rows,
    evidenceScore: profileScore(rows.map((r) => r.score)),
    verifiedCount: known.filter((e) => verificationStatus(e) === "verified").length,
  };
}

/**
 * Recomputes and stores a user's skill scores from their current evidence
 * (active resume, GitHub, peers, self-ratings). Replaces their SkillScore
 * rows (only scores above 0 are stored; slugs the catalog doesn't know are
 * skipped), updates Profile.evidenceScore and appends a ScoreHistory row
 * when the score changed.
 *
 * Concurrency: a transaction-scoped advisory lock keyed on the user
 * serialises recomputes for the same user (from a request and a job, say),
 * so delete+insert never interleave and the last writer stores scores
 * computed from evidence read after the previous writer committed.
 */
export async function recomputeUserScores(userId: string): Promise<{ evidenceScore: number; skills: number }> {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('score:' || ${userId}))`;
    // Evidence is read after the lock, so it reflects every committed change.
    const { rows, evidenceScore, verifiedCount } = await computeUserScores(userId);
    const before = await tx.profile.findUnique({ where: { userId }, select: { evidenceScore: true, scoreUpdatedAt: true } });

    await tx.skillScore.deleteMany({ where: { userId } });
    if (rows.length > 0) await tx.skillScore.createMany({ data: rows.map((r) => ({ userId, ...r })) });
    await tx.profile.updateMany({ where: { userId }, data: { evidenceScore, scoreUpdatedAt: new Date() } });

    if (before && (before.evidenceScore !== evidenceScore || before.scoreUpdatedAt === null)) {
      await tx.scoreHistory.create({ data: { userId, evidenceScore, skillCount: rows.length, verifiedCount } });
    }
    return { evidenceScore, skills: rows.length };
  });
  await invalidate(`profile:${userId}`);
  return result;
}

/**
 * Queues a recompute. Coalesced by dedupeKey: however many changes land
 * before the worker runs, the user is recomputed once, from the latest data.
 */
export async function scheduleScoreRecompute(db: Db, userId: string): Promise<void> {
  await enqueue(db, "score.recompute", { userId }, { dedupeKey: `score:${userId}`, maxAttempts: 5 });
}

/**
 * For request paths where the user expects to see their new score at once:
 * recompute inline. The evidence write has already committed, so a failure
 * must not fail the action -- it is handed to the job queue to retry.
 */
export async function recomputeUserScoresSafely(userId: string): Promise<void> {
  try {
    await recomputeUserScores(userId);
  } catch (err) {
    logger.error("inline score recompute failed; queued for retry", { userId, err });
    try {
      await scheduleScoreRecompute(prisma, userId);
    } catch (enqueueErr) {
      logger.error("could not queue score recompute", { userId, err: enqueueErr });
    }
  }
}

export type SkillExplanation = SkillScoreExplanation & { name: string };

/** Per-skill score explanations for a user, strongest first. Read-only. */
export async function explainUserScores(userId: string): Promise<{
  evidenceScore: number;
  skills: SkillExplanation[];
  history: { evidenceScore: number; skillCount: number; verifiedCount: number; createdAt: Date }[];
}> {
  const [evidence, profile, history] = await Promise.all([
    loadEvidence(userId),
    prisma.profile.findUnique({ where: { userId }, select: { evidenceScore: true } }),
    prisma.scoreHistory.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { evidenceScore: true, skillCount: true, verifiedCount: true, createdAt: true },
    }),
  ]);
  const names = await prisma.skill.findMany({
    where: { slug: { in: evidence.map((e) => e.slug) } },
    select: { slug: true, name: true },
  });
  const nameBySlug = new Map(names.map((n) => [n.slug, n.name]));
  const skills = evidence
    .filter((e) => nameBySlug.has(e.slug))
    .map((e) => ({ ...explainSkillScore(e), name: nameBySlug.get(e.slug)! }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { evidenceScore: profile?.evidenceScore ?? 0, skills, history: history.reverse() };
}
