import type { GithubEvidenceSkill, PeerEvidenceSkill, ResumeEvidenceSkill } from "@/lib/skill-grid";
import { SKILL_RATING_LABELS, type SkillRatingLevel, type UserSkillEntry } from "@/lib/skills";

/**
 * Version of the rules in this file. Every stored score carries it; the
 * "scores.policy" job recomputes whoever is behind (lib/skill-score.ts).
 *   1  GitHub and peers in three coarse levels; one teammate's rating verified a skill.
 *   2  GitHub strength from share, repos and recency; 1-5 peer ratings, and
 *      two raters needed to verify; skills implied by a resume count half.
 */
export const SCORING_VERSION = 2;

/** Points each evidence source contributes at full strength. Sums to 100. */
export const SOURCE_WEIGHTS = { github: 45, peers: 25, resume: 20, self: 10 } as const;

type GridLevel = 0 | 2 | 3 | 4;

export type SkillEvidence = {
  slug: string;
  self: GridLevel;
  resume: boolean;
  github: GridLevel;
  peers: GridLevel;
  /** Exact 0..1 strengths. Missing = derive from the coarse level (older evidence). */
  resumeStrength?: number;
  githubStrength?: number;
  peerStrength?: number;
  /** Distinct teammates behind `peers`, and their mean rating (1..5). */
  peerRaters?: number;
  peerRating?: number;
};

/** A skill only implied by another one on the resume (FastAPI implies Python) counts this much. */
export const IMPLIED_RESUME_STRENGTH = 0.5;
/** One teammate can give at most this share of the peer points; two or more can give all of them. */
export const SINGLE_RATER_FACTOR = 0.6;
export const RATERS_TO_VERIFY = 2;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/**
 * 0..1 from a mean 1-5 rating and the number of distinct raters. The second
 * rater is worth the most: it lifts the ceiling from 60% to 100%. Further
 * raters move the mean but cannot push past the cap.
 */
export function peerStrength(meanRating: number, raters: number): number {
  if (raters <= 0) return 0;
  return clamp01(meanRating / 5) * (raters >= RATERS_TO_VERIFY ? 1 : SINGLE_RATER_FACTOR);
}

/** Share of each source's points this evidence earns, 0..1. */
function fractions(e: SkillEvidence): Record<keyof typeof SOURCE_WEIGHTS, number> {
  return {
    github: clamp01(e.githubStrength ?? e.github / 4),
    peers: clamp01(e.peerStrength ?? e.peers / 4),
    resume: e.resume ? clamp01(e.resumeStrength ?? 1) : 0,
    self: clamp01(e.self / 4),
  };
}

const SELF_LEVEL: Record<SkillRatingLevel, GridLevel> = {
  BEGINNER: 2,
  INTERMEDIATE: 3,
  ADVANCED: 4,
};

/** Weighted evidence score, integer 0..100. Only the final sum is rounded. */
export function skillScore(e: SkillEvidence): number {
  const f = fractions(e);
  const sum =
    SOURCE_WEIGHTS.github * f.github +
    SOURCE_WEIGHTS.peers * f.peers +
    SOURCE_WEIGHTS.resume * f.resume +
    SOURCE_WEIGHTS.self * f.self;
  return Math.round(sum);
}

/** True when the user's own rating is the only thing behind the skill. */
export function isSelfOnly(e: SkillEvidence): boolean {
  return e.self > 0 && !e.resume && e.github === 0 && e.peers === 0;
}

/** Rounded mean of the top 5 skill scores, zero-padded when fewer than 5. */
export function profileScore(scores: readonly number[]): number {
  const top = [...scores].sort((a, b) => b - a).slice(0, 5);
  return Math.round(top.reduce((a, b) => a + b, 0) / 5);
}

/** One entry per slug across all sources, ordered by slug. */
export function collectEvidence(input: {
  userSkills: readonly UserSkillEntry[];
  resumeSkills: readonly (string | ResumeEvidenceSkill)[];
  githubSkills: readonly GithubEvidenceSkill[];
  peerSkills: readonly PeerEvidenceSkill[];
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
  for (const s of input.resumeSkills) {
    const e = get(typeof s === "string" ? s : s.slug);
    e.resume = true;
    if (typeof s !== "string" && s.impliedBy) e.resumeStrength = IMPLIED_RESUME_STRENGTH;
  }
  for (const s of input.githubSkills) {
    const e = get(s.slug);
    e.github = s.level;
    if (s.strength !== undefined) e.githubStrength = s.strength;
  }
  for (const s of input.peerSkills) {
    const e = get(s.slug);
    e.peers = s.level;
    if (s.raters !== undefined) e.peerRaters = s.raters;
    if (s.rating !== undefined) {
      e.peerRating = s.rating;
      e.peerStrength = peerStrength(s.rating, s.raters ?? 1);
    }
  }
  return [...map.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export type VerificationStatus = "verified" | "supported" | "claimed";

export type SkillScoreExplanation = {
  slug: string;
  score: number;
  status: VerificationStatus;
  contributions: { source: keyof typeof SOURCE_WEIGHTS; points: number; max: number; detail: string }[];
};

const SELF_LABEL: Record<Exclude<GridLevel, 0>, string> = {
  2: SKILL_RATING_LABELS.BEGINNER,
  3: SKILL_RATING_LABELS.INTERMEDIATE,
  4: SKILL_RATING_LABELS.ADVANCED,
};
/** How strong GitHub evidence is, in the same words the grid uses (EvidenceGrid LEVEL_TEXT). */
const STRENGTH_LABEL: Record<Exclude<GridLevel, 0>, string> = { 2: "some", 3: "solid", 4: "strong" };

/**
 * Verification status of a skill, from the strongest evidence behind it:
 * "verified" -- GitHub code, or ratings from at least two teammates;
 * "supported" -- on the active resume, or rated by a single teammate;
 * "claimed" -- self-rating only.
 * Unverified claims never count as verified, however high they are rated.
 */
export function verificationStatus(e: SkillEvidence): VerificationStatus {
  if (e.github > 0 || (e.peers > 0 && (e.peerRaters ?? 0) >= RATERS_TO_VERIFY)) return "verified";
  if (e.resume || e.peers > 0) return "supported";
  return "claimed";
}

/**
 * Per-source breakdown of skillScore(). The contributions are unrounded
 * shares, so they may not sum exactly to `score`, which is rounded once.
 */
export function explainSkillScore(e: SkillEvidence): SkillScoreExplanation {
  const f = fractions(e);
  const part = (source: keyof typeof SOURCE_WEIGHTS, detail: string) => ({
    source,
    points: Math.round(SOURCE_WEIGHTS[source] * f[source] * 10) / 10,
    max: SOURCE_WEIGHTS[source],
    detail,
  });
  return {
    slug: e.slug,
    score: skillScore(e),
    status: verificationStatus(e),
    contributions: [
      part("github", e.github ? `GitHub: ${STRENGTH_LABEL[e.github]} evidence in your repositories` : "No GitHub evidence"),
      part("peers", peerDetail(e)),
      part(
        "resume",
        !e.resume ? "Not on the active resume" : f.resume < 1 ? "Implied by another skill on the active resume" : "Listed on the active resume",
      ),
      part("self", e.self ? `Self-rated ${SELF_LABEL[e.self]}` : "Not self-rated"),
    ],
  };
}

function peerDetail(e: SkillEvidence): string {
  if (!e.peers) return "No peer ratings";
  const raters = e.peerRaters ?? 1;
  const mean = e.peerRating === undefined ? "" : `, average ${e.peerRating.toFixed(1)} of 5`;
  const who = `Rated by ${raters} ${raters === 1 ? "teammate" : "teammates"}${mean}`;
  return raters >= RATERS_TO_VERIFY ? who : `${who}. One more rater unlocks full points and verification`;
}
