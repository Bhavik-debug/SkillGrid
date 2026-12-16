import type { Prisma, ScoreReason } from "@prisma/client";

import { findActiveResume, findGithubPayload, findPeerPayload } from "@/lib/evidence";
import { githubRows, peerRows, resumeRows, selfRows, syncLedger, type LedgerRow } from "@/lib/evidence-ledger";
import { enqueue, type Db } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { logger } from "@/lib/server/logger";
import { githubSkillsFromPayload, peerSkillsFromPayload, resumeEvidenceFromPayload } from "@/lib/skill-grid";
import {
  SCORING_VERSION,
  collectEvidence,
  explainSkillScore,
  isSelfOnly,
  profileScore,
  skillScore,
  verificationStatus,
  type SkillEvidence,
  type SkillScoreExplanation,
} from "@/lib/skill-score-core";
import { getUserSkills } from "@/lib/user-skills";

type ComputedScores = {
  rows: { skillId: string; score: number; verified: boolean; selfOnly: boolean }[];
  evidenceScore: number;
  verifiedCount: number;
};

async function loadSources(userId: string) {
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { activeResumeId: true } });
  const [userSkills, resume, githubPayload, peerPayload] = await Promise.all([
    getUserSkills(userId),
    findActiveResume(userId, profile?.activeResumeId ?? null),
    findGithubPayload(userId),
    findPeerPayload(userId),
  ]);
  const resumeSkills = resumeEvidenceFromPayload(resume?.payload ?? null);
  const githubSkills = githubSkillsFromPayload(githubPayload);
  const peerSkills = peerSkillsFromPayload(peerPayload);
  const evidence = collectEvidence({ userSkills, resumeSkills, githubSkills, peerSkills });
  return { userSkills, resume, resumeSkills, githubPayload, githubSkills, evidence };
}

async function skillIds(slugs: readonly string[]): Promise<Map<string, string>> {
  const rows = await prisma.skill.findMany({ where: { slug: { in: [...new Set(slugs)] } }, select: { id: true, slug: true } });
  return new Map(rows.map((s) => [s.slug, s.id]));
}

function score(evidence: readonly SkillEvidence[], ids: ReadonlyMap<string, string>): ComputedScores {
  const known = evidence.filter((e) => ids.has(e.slug));
  const rows = known
    .map((e) => ({
      skillId: ids.get(e.slug)!,
      score: skillScore(e),
      verified: verificationStatus(e) === "verified",
      selfOnly: isSelfOnly(e),
    }))
    .filter((r) => r.score > 0);
  return {
    rows,
    evidenceScore: profileScore(rows.map((r) => r.score)),
    verifiedCount: known.filter((e) => verificationStatus(e) === "verified").length,
  };
}

/** Computes, without storing, a user's skill scores from their current evidence. */
export async function computeUserScores(userId: string): Promise<ComputedScores> {
  const { evidence } = await loadSources(userId);
  return score(evidence, await skillIds(evidence.map((e) => e.slug)));
}

/** Everything the ledger should currently say about a user. */
async function ledgerRows(userId: string, src: Awaited<ReturnType<typeof loadSources>>): Promise<LedgerRow[]> {
  const [resumeRow, ratings] = await Promise.all([
    src.resume ? prisma.resume.findUnique({ where: { evidenceId: src.resume.id }, select: { id: true } }) : null,
    prisma.peerFeedback.findMany({
      where: { toUserId: userId },
      select: { id: true, rating: true, skill: { select: { slug: true } }, hackathon: { select: { slug: true } } },
    }),
  ]);
  return [
    ...selfRows(src.userSkills),
    ...(src.resume ? resumeRows(resumeRow?.id ?? src.resume.id, src.resume.payload, src.resumeSkills) : []),
    ...githubRows(src.githubPayload, src.githubSkills),
    ...peerRows(ratings.map((r) => ({ id: r.id, slug: r.skill.slug, rating: r.rating, hackathon: r.hackathon.slug }))),
  ];
}

/**
 * Recomputes and stores a user's skill scores from their current evidence
 * (active resume, GitHub, peers, self-ratings). Replaces their SkillScore
 * rows (only scores above 0 are stored; slugs the catalog doesn't know are
 * skipped), updates Profile.evidenceScore, brings the provenance ledger up
 * to date and records a ScoreHistory row when something changed.
 *
 * Concurrency: a transaction-scoped advisory lock keyed on the user
 * serialises recomputes for the same user (from a request and a job, say),
 * so delete+insert never interleave and the last writer stores scores
 * computed from evidence read after the previous writer committed.
 */
export async function recomputeUserScores(
  userId: string,
  reason: ScoreReason = "RECOMPUTED",
): Promise<{ evidenceScore: number; skills: number }> {
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('score:' || ${userId}))`;
      // The account may have been deleted while this job was queued.
      if (!(await tx.user.findUnique({ where: { id: userId }, select: { id: true } }))) return { evidenceScore: 0, skills: 0 };

      // Evidence is read after the lock, so it reflects every committed change.
      const src = await loadSources(userId);
      const wanted = await ledgerRows(userId, src);
      const ids = await skillIds([...src.evidence.map((e) => e.slug), ...wanted.map((r) => r.slug)]);
      const { rows, evidenceScore, verifiedCount } = score(src.evidence, ids);

      const before = await tx.profile.findUnique({ where: { userId }, select: { evidenceScore: true, scoreUpdatedAt: true } });
      const old = await tx.skillScore.findMany({ where: { userId }, select: { skillId: true, score: true, verified: true } });

      await tx.skillScore.deleteMany({ where: { userId } });
      if (rows.length > 0) {
        await tx.skillScore.createMany({ data: rows.map((r) => ({ userId, scoringVersion: SCORING_VERSION, ...r })) });
      }
      await tx.profile.updateMany({
        where: { userId },
        data: { evidenceScore, scoreUpdatedAt: new Date(), scoringVersion: SCORING_VERSION },
      });
      await syncLedger(
        tx,
        userId,
        wanted.flatMap(({ slug, ...row }) => {
          const skillId = ids.get(slug);
          return skillId ? [{ skillId, ...row }] : [];
        }),
      );

      const fingerprint = (list: { skillId: string; score: number; verified: boolean }[]) =>
        list.map((r) => `${r.skillId}:${r.score}:${r.verified}`).sort().join();
      const changed = before !== null && (before.evidenceScore !== evidenceScore || before.scoreUpdatedAt === null || fingerprint(old) !== fingerprint(rows));
      if (changed) await recordHistory(tx, { userId, evidenceScore, skillCount: rows.length, verifiedCount, reason });
      return { evidenceScore, skills: rows.length };
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  await invalidate(`profile:${userId}`);
  return result;
}

const COALESCE_MS = 10 * 60_000;

/**
 * One row per real change. Clicking through ratings produces many changes a
 * few seconds apart, so a change within ten minutes of the last one, for the
 * same reason, updates that row; if it ends where it started, the row goes.
 */
async function recordHistory(
  tx: Prisma.TransactionClient,
  next: { userId: string; evidenceScore: number; skillCount: number; verifiedCount: number; reason: ScoreReason },
): Promise<void> {
  const [last, previous] = await tx.scoreHistory.findMany({
    where: { userId: next.userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 2,
  });
  const same = (a: typeof last | undefined) =>
    a !== undefined && a.evidenceScore === next.evidenceScore && a.skillCount === next.skillCount && a.verifiedCount === next.verifiedCount;
  const data = { ...next, scoringVersion: SCORING_VERSION };

  if (last && last.reason === next.reason && Date.now() - last.createdAt.getTime() < COALESCE_MS) {
    if (same(previous)) await tx.scoreHistory.delete({ where: { id: last.id } });
    else await tx.scoreHistory.update({ where: { id: last.id }, data });
    return;
  }
  // One skill's score moved without moving anything the history shows.
  if (same(last)) return;
  await tx.scoreHistory.create({ data });
}

/**
 * Queues a recompute. Coalesced by dedupeKey: however many changes land
 * before the worker runs, the user is recomputed once, from the latest data.
 */
export async function scheduleScoreRecompute(db: Db, userId: string, reason: ScoreReason = "RECOMPUTED"): Promise<void> {
  await enqueue(db, "score.recompute", { userId, reason }, { dedupeKey: `score:${userId}`, maxAttempts: 5 });
}

/**
 * For request paths where the user expects to see their new score at once:
 * recompute inline. The evidence write has already committed, so a failure
 * must not fail the action -- it is handed to the job queue to retry.
 */
export async function recomputeUserScoresSafely(userId: string, reason: ScoreReason = "RECOMPUTED"): Promise<void> {
  try {
    await recomputeUserScores(userId, reason);
  } catch (err) {
    logger.error("inline score recompute failed; queued for retry", { userId, err });
    try {
      await scheduleScoreRecompute(prisma, userId, reason);
    } catch (enqueueErr) {
      logger.error("could not queue score recompute", { userId, err: enqueueErr });
    }
  }
}

/**
 * Queues a recompute for everyone whose scores were computed under an older
 * SCORING_VERSION. Peer evidence is rebuilt first: its payload format is part
 * of the policy. Runs every few minutes; a no-op once everyone is current.
 */
export async function queueOutdatedScores(limit = 500): Promise<number> {
  const outdated = await prisma.profile.findMany({
    where: { scoringVersion: { lt: SCORING_VERSION } },
    select: { userId: true },
    orderBy: { userId: "asc" },
    take: limit,
  });
  const { rebuildPeerEvidence } = await import("@/lib/peer-feedback");
  for (const { userId } of outdated) {
    await rebuildPeerEvidence(userId);
    await scheduleScoreRecompute(prisma, userId, "POLICY_CHANGED");
  }
  return outdated.length;
}

/** One reason behind a skill's points, as shown to its owner. */
export type EvidenceItem = {
  source: "self" | "resume" | "github";
  ref: string;
  summary: string;
  /** Resume evidence for a skill it doesn't name: the skill it names that requires this one. */
  impliedBy: string | null;
  confidence: number;
  since: Date;
  demo: boolean;
};

export type SkillExplanation = SkillScoreExplanation & { name: string; evidence: EvidenceItem[] };

const SOURCE_KEY = { SELF: "self", RESUME: "resume", GITHUB: "github" } as const;

function describe(source: keyof typeof SOURCE_KEY, ref: string, raw: unknown, impliedBy: string | null): string {
  const d = (raw ?? {}) as Record<string, string | number | null | undefined>;
  if (source === "SELF") return `Your own rating: ${d.label}`;
  if (source === "RESUME") {
    const where = `${d.filename ?? "Resume"}${d.page ? `, page ${d.page}` : ""}`;
    if (impliedBy) return `${where}: implied by ${impliedBy}`;
    return d.snippet ? `${where}: \u201c${d.snippet}\u201d` : where;
  }
  const size =
    typeof d.bytes === "number" && d.bytes > 0
      ? `, ${Math.max(1, Math.round(d.bytes / 1024)).toLocaleString("en")} KB`
      : d.via === "topic"
        ? ", repository topic"
        : "";
  const pushed = d.pushedAt ? `, last pushed ${String(d.pushedAt).slice(0, 10)}` : "";
  return `${ref}${size}${pushed}`;
}

/** Per-skill score explanations for a user, strongest first, linked to the evidence behind them. Read-only. */
export async function explainUserScores(userId: string): Promise<{
  evidenceScore: number;
  scoringVersion: number;
  skills: SkillExplanation[];
  history: {
    evidenceScore: number;
    skillCount: number;
    verifiedCount: number;
    reason: ScoreReason;
    scoringVersion: number;
    createdAt: Date;
  }[];
}> {
  const [{ evidence }, profile, history, ledger] = await Promise.all([
    loadSources(userId),
    prisma.profile.findUnique({ where: { userId }, select: { evidenceScore: true, scoringVersion: true } }),
    prisma.scoreHistory.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { evidenceScore: true, skillCount: true, verifiedCount: true, reason: true, scoringVersion: true, createdAt: true },
    }),
    prisma.skillEvidence.findMany({
      where: { userId, supersededAt: null },
      orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
      include: { skill: { select: { slug: true } } },
    }),
  ]);
  const impliedBySlug = (detail: unknown) => (detail as { impliedBy?: string } | null)?.impliedBy ?? null;
  const names = await prisma.skill.findMany({
    where: { slug: { in: [...evidence.map((e) => e.slug), ...ledger.flatMap((r) => impliedBySlug(r.detail) ?? [])] } },
    select: { slug: true, name: true },
  });
  const nameBySlug = new Map(names.map((n) => [n.slug, n.name]));

  const items = new Map<string, EvidenceItem[]>();
  for (const row of ledger) {
    // Individual peer ratings stay out: with few raters they would identify who gave them.
    if (row.source === "PEER") continue;
    const list = items.get(row.skill.slug) ?? [];
    const by = impliedBySlug(row.detail);
    const impliedBy = by && (nameBySlug.get(by) ?? by);
    list.push({
      source: SOURCE_KEY[row.source],
      ref: row.sourceRef,
      summary: describe(row.source, row.sourceRef, row.detail, impliedBy),
      impliedBy,
      confidence: row.confidence,
      since: row.createdAt,
      demo: (row.detail as { demo?: boolean } | null)?.demo === true,
    });
    items.set(row.skill.slug, list);
  }

  const skills = evidence
    .filter((e) => nameBySlug.has(e.slug))
    .map((e) => ({ ...explainSkillScore(e), name: nameBySlug.get(e.slug)!, evidence: items.get(e.slug) ?? [] }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return {
    evidenceScore: profile?.evidenceScore ?? 0,
    scoringVersion: profile?.scoringVersion ?? SCORING_VERSION,
    skills,
    history: history.reverse(),
  };
}
