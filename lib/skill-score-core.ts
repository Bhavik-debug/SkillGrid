import type { GithubEvidenceSkill } from "@/lib/skill-grid";
import type { UserSkillEntry } from "@/lib/skills";

/** Points each evidence source contributes at full strength. Sums to 100. */
export const SOURCE_WEIGHTS = { github: 45, peers: 25, resume: 20, self: 10 } as const;

type GridLevel = 0 | 2 | 3 | 4;

export type SkillEvidence = {
  slug: string;
  self: GridLevel;
  resume: boolean;
  github: GridLevel;
  peers: GridLevel;
};

const SELF_LEVEL: Record<UserSkillEntry["level"], GridLevel> = {
  BEGINNER: 2,
  INTERMEDIATE: 3,
  ADVANCED: 4,
};

/** Weighted evidence score, integer 0..100. Only the final sum is rounded. */
export function skillScore(e: SkillEvidence): number {
  const sum =
    SOURCE_WEIGHTS.github * (e.github / 4) +
    SOURCE_WEIGHTS.peers * (e.peers / 4) +
    SOURCE_WEIGHTS.resume * (e.resume ? 1 : 0) +
    SOURCE_WEIGHTS.self * (e.self / 4);
  return Math.round(sum);
}

/** Rounded mean of the top 5 skill scores, zero-padded when fewer than 5. */
export function profileScore(scores: readonly number[]): number {
  const top = [...scores].sort((a, b) => b - a).slice(0, 5);
  return Math.round(top.reduce((a, b) => a + b, 0) / 5);
}

/** One entry per slug across all sources, ordered by slug. */
export function collectEvidence(input: {
  userSkills: readonly UserSkillEntry[];
  resumeSkills: readonly string[];
  githubSkills: readonly GithubEvidenceSkill[];
  peerSkills: readonly GithubEvidenceSkill[];
}): SkillEvidence[] {
  const map = new Map<string, SkillEvidence>();
  const get = (slug: string) => {
    let e = map.get(slug);
    if (!e) {
      e = { slug, self: 0, resume: false, github: 0, peers: 0 };
      map.set(slug, e);
    }
    return e;
  };
  for (const s of input.userSkills) get(s.slug).self = SELF_LEVEL[s.level];
  for (const slug of input.resumeSkills) get(slug).resume = true;
  for (const s of input.githubSkills) get(s.slug).github = s.level;
  for (const s of input.peerSkills) get(s.slug).peers = s.level;
  return [...map.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export type VerificationStatus = "verified" | "supported" | "claimed";

export type SkillScoreExplanation = {
  slug: string;
  score: number;
  status: VerificationStatus;
  contributions: { source: keyof typeof SOURCE_WEIGHTS; points: number; max: number; detail: string }[];
};

const LEVEL_LABEL: Record<GridLevel, string> = { 0: "none", 2: "beginner", 3: "intermediate", 4: "advanced" };

/**
 * Verification status of a skill, from the strongest evidence behind it:
 * "verified" -- GitHub code or teammate ratings (third-party evidence);
 * "supported" -- on the active resume (a document, but still self-authored);
 * "claimed" -- self-rating only.
 * Unverified claims never count as verified, however high they are rated.
 */
export function verificationStatus(e: SkillEvidence): VerificationStatus {
  if (e.github > 0 || e.peers > 0) return "verified";
  if (e.resume) return "supported";
  return "claimed";
}

/**
 * Per-source breakdown of skillScore(). The contributions are unrounded
 * shares, so they may not sum exactly to `score`, which is rounded once.
 */
export function explainSkillScore(e: SkillEvidence): SkillScoreExplanation {
  const part = (source: keyof typeof SOURCE_WEIGHTS, fraction: number, detail: string) => ({
    source,
    points: Math.round(SOURCE_WEIGHTS[source] * fraction * 10) / 10,
    max: SOURCE_WEIGHTS[source],
    detail,
  });
  return {
    slug: e.slug,
    score: skillScore(e),
    status: verificationStatus(e),
    contributions: [
      part("github", e.github / 4, e.github ? `GitHub activity at ${LEVEL_LABEL[e.github]} level` : "No GitHub evidence"),
      part("peers", e.peers / 4, e.peers ? `Teammates rated ${LEVEL_LABEL[e.peers]}` : "No peer ratings"),
      part("resume", e.resume ? 1 : 0, e.resume ? "Listed on the active resume" : "Not on the active resume"),
      part("self", e.self / 4, e.self ? `Self-rated ${LEVEL_LABEL[e.self]}` : "Not self-rated"),
    ],
  };
}
