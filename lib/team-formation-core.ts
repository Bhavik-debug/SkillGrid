// Team formation engine: candidate ranking + greedy team completion.
//
// Pure and deterministic: no DB, network or clock. lib/team-formation.ts loads
// the facts (requirements, current members, candidate pool) and calls this.
//
// Model
// -----
// A team needs a set of requirements R, each a catalog skill with a weight
// (importance 1..3). Coverage of a requirement is the strongest evidence any
// member has for it, saturating at COVERED_AT:
//
//     cov(r) = min(1, max_{m in team} score(m, r) / COVERED_AT)
//
// The team objective is weighted coverage  F(T) = Σ_r w_r · cov_T(r) / Σ_r w_r.
// F is monotone and submodular (a max of per-member values per requirement,
// summed with non-negative weights), so picking the member with the largest
// marginal gain at each step -- the classic greedy for weighted max-coverage --
// is within (1 - 1/e) of the optimal team of the same size. That is a far
// better guarantee than ranking candidates independently, which happily picks
// three React experts for a team that also needs a database person.
//
// Each candidate's ranking score blends that coverage gain with secondary,
// explainable signals:
//
//     total = 100 · (0.60 · gain + 0.15 · evidence + 0.15 · availability + 0.10 · intent)
//
//   gain          marginal coverage gain normalised by total weight (0..1)
//   evidence      how much of the candidate's matched skill score is verified
//                 (GitHub / peer feedback) blended with their profile score
//   availability  overlap with the current members' stated availability
//   intent        1 when they are actively looking for a team in this hackathon
//
// Ties break on userId so the output is stable across runs.

export type Availability = "WEEKDAYS" | "WEEKENDS" | "BOTH" | "FLEXIBLE";

export type Requirement = { slug: string; name: string; weight: number };

export type CandidateSkill = {
  slug: string;
  score: number; // 0..100, stored SkillScore
  verified: boolean; // backed by GitHub or peer evidence, not just claims
};

export type Candidate = {
  userId: string;
  name: string;
  availability: Availability | null;
  evidenceScore: number; // 0..100 profile score
  lookingForTeam: boolean;
  skills: readonly CandidateSkill[];
};

export type TeamContext = {
  requirements: readonly Requirement[];
  /** Per current member: their skill scores. Used to compute existing coverage. */
  members: readonly { availability: Availability | null; skills: readonly CandidateSkill[] }[];
};

export const COVERED_AT = 60;
export const WEIGHTS = { gain: 0.6, evidence: 0.15, availability: 0.15, intent: 0.1 } as const;
export const MAX_REQUIREMENT_WEIGHT = 3;

export type MatchedSkill = {
  slug: string;
  name: string;
  score: number;
  verified: boolean;
  /** Coverage this candidate adds for the requirement, 0..1, before weighting. */
  adds: number;
};

export type Recommendation = {
  userId: string;
  name: string;
  score: number; // 0..100
  breakdown: { gain: number; evidence: number; availability: number; intent: number };
  matched: MatchedSkill[];
  missing: { slug: string; name: string }[];
  reasons: string[];
};

export type TeamPlan = {
  picks: Recommendation[];
  coverageBefore: number; // 0..100
  coverageAfter: number; // 0..100
  requirements: { slug: string; name: string; weight: number; before: number; after: number }[];
  gaps: { slug: string; name: string }[]; // still under-covered after the picks
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function clampWeight(w: number): number {
  if (!Number.isFinite(w)) return 1;
  return Math.min(MAX_REQUIREMENT_WEIGHT, Math.max(1, Math.round(w)));
}

/** Requirements de-duplicated by slug (first wins) with weights clamped to 1..3. */
export function normaliseRequirements(reqs: readonly Requirement[]): Requirement[] {
  const seen = new Set<string>();
  const out: Requirement[] = [];
  for (const r of reqs) {
    if (!r.slug || seen.has(r.slug)) continue;
    seen.add(r.slug);
    out.push({ slug: r.slug, name: r.name, weight: clampWeight(r.weight) });
  }
  return out;
}

export function skillCoverage(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0;
  return Math.min(1, score / COVERED_AT);
}

/** Current coverage per requirement slug, 0..1. */
export function coverageOf(
  requirements: readonly Requirement[],
  people: readonly { skills: readonly CandidateSkill[] }[],
): Map<string, number> {
  const cov = new Map<string, number>();
  for (const r of requirements) cov.set(r.slug, 0);
  for (const p of people) {
    for (const s of p.skills) {
      if (!cov.has(s.slug)) continue;
      cov.set(s.slug, Math.max(cov.get(s.slug)!, skillCoverage(s.score)));
    }
  }
  return cov;
}

/** Weighted coverage of the whole requirement set, 0..1. Empty requirements count as fully covered. */
export function weightedCoverage(requirements: readonly Requirement[], cov: ReadonlyMap<string, number>): number {
  const total = requirements.reduce((sum, r) => sum + r.weight, 0);
  if (total === 0) return 1;
  return requirements.reduce((sum, r) => sum + r.weight * (cov.get(r.slug) ?? 0), 0) / total;
}

/**
 * 1 when the two schedules overlap fully, 0 when they cannot (weekdays vs weekends).
 * Unknown availability is neutral (0.5) rather than penalised as a mismatch.
 */
export function availabilityOverlap(a: Availability | null, b: Availability | null): number {
  if (a === null || b === null) return 0.5;
  if (a === "FLEXIBLE" || b === "FLEXIBLE" || a === "BOTH" || b === "BOTH") return 1;
  return a === b ? 1 : 0;
}

function availabilityScore(candidate: Availability | null, members: readonly { availability: Availability | null }[]): number {
  if (members.length === 0) return candidate === null ? 0.5 : 1;
  return members.reduce((sum, m) => sum + availabilityOverlap(candidate, m.availability), 0) / members.length;
}

function evidenceScore(candidate: Candidate, matched: readonly MatchedSkill[]): number {
  const matchedTotal = matched.reduce((s, m) => s + m.score, 0);
  const verifiedShare = matchedTotal === 0 ? 0 : matched.filter((m) => m.verified).reduce((s, m) => s + m.score, 0) / matchedTotal;
  const profile = Math.min(100, Math.max(0, candidate.evidenceScore)) / 100;
  return 0.5 * verifiedShare + 0.5 * profile;
}

/** Scores one candidate against the current coverage state. */
export function scoreCandidate(
  candidate: Candidate,
  requirements: readonly Requirement[],
  cov: ReadonlyMap<string, number>,
  members: TeamContext["members"],
): Recommendation {
  const totalWeight = requirements.reduce((s, r) => s + r.weight, 0) || 1;
  const bySlug = new Map(candidate.skills.map((s) => [s.slug, s]));

  const matched: MatchedSkill[] = [];
  const missing: { slug: string; name: string }[] = [];
  let gain = 0;
  for (const r of requirements) {
    const s = bySlug.get(r.slug);
    if (!s || s.score <= 0) {
      missing.push({ slug: r.slug, name: r.name });
      continue;
    }
    const adds = Math.max(0, skillCoverage(s.score) - (cov.get(r.slug) ?? 0));
    gain += r.weight * adds;
    matched.push({ slug: r.slug, name: r.name, score: s.score, verified: s.verified, adds: round2(adds) });
  }
  matched.sort((a, b) => b.adds - a.adds || b.score - a.score || a.slug.localeCompare(b.slug));

  const breakdown = {
    gain: round2(gain / totalWeight),
    evidence: round2(evidenceScore(candidate, matched)),
    availability: round2(availabilityScore(candidate.availability, members)),
    intent: candidate.lookingForTeam ? 1 : 0,
  };
  const score = Math.round(
    100 *
      (WEIGHTS.gain * breakdown.gain +
        WEIGHTS.evidence * breakdown.evidence +
        WEIGHTS.availability * breakdown.availability +
        WEIGHTS.intent * breakdown.intent),
  );

  return {
    userId: candidate.userId,
    name: candidate.name,
    score,
    breakdown,
    matched,
    missing,
    reasons: explain(matched, breakdown, candidate),
  };
}

function explain(matched: readonly MatchedSkill[], b: Recommendation["breakdown"], c: Candidate): string[] {
  const reasons: string[] = [];
  const filling = matched.filter((m) => m.adds > 0);
  if (filling.length > 0) {
    reasons.push(`Fills gaps in ${filling.map((m) => `${m.name} (${m.score})`).join(", ")}.`);
  } else if (matched.length > 0) {
    reasons.push(`Holds ${matched.map((m) => m.name).join(", ")}, which the team already covers.`);
  }
  const verified = matched.filter((m) => m.verified).map((m) => m.name);
  if (verified.length > 0) reasons.push(`Verified by GitHub or peer feedback: ${verified.join(", ")}.`);
  const unverified = matched.filter((m) => !m.verified).map((m) => m.name);
  if (unverified.length > 0) reasons.push(`Self-reported or resume only: ${unverified.join(", ")}.`);
  if (b.availability === 1 && c.availability) reasons.push("Availability matches the team.");
  else if (b.availability === 0) reasons.push("Availability does not overlap with the team.");
  if (c.lookingForTeam) reasons.push("Actively looking for a team in this hackathon.");
  return reasons;
}

function compareRecs(a: Recommendation, b: Recommendation): number {
  return b.score - a.score || b.breakdown.gain - a.breakdown.gain || a.userId.localeCompare(b.userId);
}

/**
 * Ranks every candidate independently against the team's current coverage.
 * Candidates who match none of the requirements are dropped: nothing about
 * them is relevant to this team, and listing them would be noise.
 */
export function rankCandidates(ctx: TeamContext, candidates: readonly Candidate[], limit = 20): Recommendation[] {
  const requirements = normaliseRequirements(ctx.requirements);
  const cov = coverageOf(requirements, ctx.members);
  return candidates
    .map((c) => scoreCandidate(c, requirements, cov, ctx.members))
    .filter((r) => r.matched.length > 0)
    .sort(compareRecs)
    .slice(0, Math.max(0, limit));
}

/**
 * Greedily fills up to `slots` seats, re-scoring the remaining pool against
 * the coverage left after each pick. Stops early once nobody adds coverage:
 * an extra member who covers nothing the team needs is not a recommendation.
 */
export function planTeam(ctx: TeamContext, candidates: readonly Candidate[], slots: number): TeamPlan {
  const requirements = normaliseRequirements(ctx.requirements);
  const cov = coverageOf(requirements, ctx.members);
  const before = new Map(cov);
  const members: { availability: Availability | null; skills: readonly CandidateSkill[] }[] = [...ctx.members];
  const pool = new Map(candidates.map((c) => [c.userId, c]));
  const picks: Recommendation[] = [];

  for (let i = 0; i < slots && pool.size > 0; i++) {
    let best: Recommendation | null = null;
    for (const c of pool.values()) {
      const rec = scoreCandidate(c, requirements, cov, members);
      if (rec.breakdown.gain <= 0) continue;
      if (!best || compareRecs(rec, best) < 0) best = rec;
    }
    if (!best) break;
    const chosen = pool.get(best.userId)!;
    pool.delete(best.userId);
    picks.push(best);
    members.push({ availability: chosen.availability, skills: chosen.skills });
    for (const s of chosen.skills) {
      if (cov.has(s.slug)) cov.set(s.slug, Math.max(cov.get(s.slug)!, skillCoverage(s.score)));
    }
  }

  return {
    picks,
    coverageBefore: Math.round(100 * weightedCoverage(requirements, before)),
    coverageAfter: Math.round(100 * weightedCoverage(requirements, cov)),
    requirements: requirements.map((r) => ({
      ...r,
      before: round2(before.get(r.slug) ?? 0),
      after: round2(cov.get(r.slug) ?? 0),
    })),
    gaps: requirements.filter((r) => (cov.get(r.slug) ?? 0) < 1).map((r) => ({ slug: r.slug, name: r.name })),
  };
}
