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
//     cov(r) = min(1, max_{m in team} value(m, r) / target)
//
// where value is the stored score, halved when nothing but the person's own
// rating is behind it (SELF_ONLY_FACTOR; callers can switch that off), and
// target defaults to COVERED_AT.
//
// The team objective is weighted coverage  F(T) = Σ_r w_r · cov_T(r) / Σ_r w_r.
// F is monotone and submodular (a max of per-member values per requirement,
// summed with non-negative weights), so picking the member with the largest
// marginal gain at each step -- the classic greedy for weighted max-coverage --
// is within (1 - 1/e) of the optimal team of the same size. That is a far
// better guarantee than ranking candidates independently, which happily picks
// three React experts for a team that also needs a database person.
// planTeam() orders by the blended score below, where gain carries 60%, so the
// bound holds for a pure-coverage greedy and is only a guide for the blend.
// That is why the UI shows the exact optimum next to the plan.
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
//
// For up to MAX_EXACT_SLOTS seats optimalTeam() also finds the team with the
// best possible coverage, so the greedy plan can be shown next to the optimum.

export type Availability = "WEEKDAYS" | "WEEKENDS" | "BOTH" | "FLEXIBLE";

export type Requirement = { slug: string; name: string; weight: number };

export type CandidateSkill = {
  slug: string;
  score: number; // 0..100, stored SkillScore
  verified: boolean; // backed by GitHub or peer evidence, not just claims
  selfOnly?: boolean; // nothing but their own rating behind it
};

export type Candidate = {
  userId: string;
  name: string;
  availability: Availability | null;
  /** Hours of the day (UTC, 0..23) they prefer to work, when they said. */
  hours?: readonly number[] | null;
  evidenceScore: number; // 0..100 profile score
  lookingForTeam: boolean;
  skills: readonly CandidateSkill[];
};

export type TeamPerson = { availability: Availability | null; hours?: readonly number[] | null; skills: readonly CandidateSkill[] };

/** How scores turn into coverage. */
export type CoverageOptions = {
  /** Score at which a requirement counts as fully covered. Default COVERED_AT. */
  target?: number;
  /** Count self-only claims at full value instead of half. Default false. */
  fullSelfCredit?: boolean;
};

export type TeamContext = CoverageOptions & {
  requirements: readonly Requirement[];
  /** Per current member: their skill scores. Used to compute existing coverage. */
  members: readonly TeamPerson[];
};

export const COVERED_AT = 60;
export const SELF_ONLY_FACTOR = 0.5;
export const MAX_EXACT_SLOTS = 3;
export const WEIGHTS = { gain: 0.6, evidence: 0.15, availability: 0.15, intent: 0.1 } as const;
export const MAX_REQUIREMENT_WEIGHT = 3;

export type MatchedSkill = {
  slug: string;
  name: string;
  score: number;
  verified: boolean;
  selfOnly: boolean;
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

/** `coverageGain` is how many points of team coverage this pick adds at the moment it is made. */
export type PlanPick = Recommendation & { coverageGain: number };

export type TeamPlan = {
  picks: PlanPick[];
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

export function skillCoverage(score: number, target = COVERED_AT): number {
  if (!Number.isFinite(score) || score <= 0) return 0;
  return Math.min(1, score / target);
}

/** What one person's skill is worth to the team, 0..1. */
export function personCoverage(s: CandidateSkill, opts: CoverageOptions = {}): number {
  const value = s.selfOnly && !opts.fullSelfCredit ? s.score * SELF_ONLY_FACTOR : s.score;
  return skillCoverage(value, opts.target);
}

/** Current coverage per requirement slug, 0..1. */
export function coverageOf(
  requirements: readonly Requirement[],
  people: readonly { skills: readonly CandidateSkill[] }[],
  opts: CoverageOptions = {},
): Map<string, number> {
  const cov = new Map<string, number>();
  for (const r of requirements) cov.set(r.slug, 0);
  for (const p of people) {
    for (const s of p.skills) {
      if (!cov.has(s.slug)) continue;
      cov.set(s.slug, Math.max(cov.get(s.slug)!, personCoverage(s, opts)));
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

/** Share of the shorter day both can work, 0..1, or null when either hasn't said. */
export function hoursOverlap(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): number | null {
  if (!a?.length || !b?.length) return null;
  const other = new Set(b);
  return a.filter((h) => other.has(h)).length / Math.min(a.length, b.length);
}

type Schedule = Pick<TeamPerson, "availability" | "hours">;

/** Days decide; preferred hours, when both gave them, can take away up to half. */
export function scheduleOverlap(a: Schedule, b: Schedule): number {
  const hours = hoursOverlap(a.hours, b.hours);
  return availabilityOverlap(a.availability, b.availability) * (hours === null ? 1 : 0.5 + 0.5 * hours);
}

function availabilityScore(candidate: Schedule, members: readonly Schedule[]): number {
  if (members.length === 0) return candidate.availability === null ? 0.5 : 1;
  return members.reduce((sum, m) => sum + scheduleOverlap(candidate, m), 0) / members.length;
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
  opts: CoverageOptions = {},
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
    const adds = Math.max(0, personCoverage(s, opts) - (cov.get(r.slug) ?? 0));
    gain += r.weight * adds;
    matched.push({ slug: r.slug, name: r.name, score: s.score, verified: s.verified, selfOnly: s.selfOnly === true, adds: round2(adds) });
  }
  matched.sort((a, b) => b.adds - a.adds || b.score - a.score || a.slug.localeCompare(b.slug));

  const breakdown = {
    gain: round2(gain / totalWeight),
    evidence: round2(evidenceScore(candidate, matched)),
    availability: round2(availabilityScore(candidate, members)),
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
  const claims = matched.filter((m) => m.selfOnly).map((m) => m.name);
  if (claims.length > 0) reasons.push(`Only their own word so far, so it counts for half: ${claims.join(", ")}.`);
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
  const cov = coverageOf(requirements, ctx.members, ctx);
  return candidates
    .map((c) => scoreCandidate(c, requirements, cov, ctx.members, ctx))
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
  const cov = coverageOf(requirements, ctx.members, ctx);
  const before = new Map(cov);
  const members: TeamPerson[] = [...ctx.members];
  const pool = new Map(candidates.map((c) => [c.userId, c]));
  const picks: PlanPick[] = [];

  for (let i = 0; i < slots && pool.size > 0; i++) {
    let best: Recommendation | null = null;
    for (const c of pool.values()) {
      const rec = scoreCandidate(c, requirements, cov, members, ctx);
      if (rec.breakdown.gain <= 0) continue;
      if (!best || compareRecs(rec, best) < 0) best = rec;
    }
    if (!best) break;
    const chosen = pool.get(best.userId)!;
    pool.delete(best.userId);
    const was = weightedCoverage(requirements, cov);
    members.push(chosen);
    for (const s of chosen.skills) {
      if (cov.has(s.slug)) cov.set(s.slug, Math.max(cov.get(s.slug)!, personCoverage(s, ctx)));
    }
    picks.push({ ...best, coverageGain: Math.round(100 * (weightedCoverage(requirements, cov) - was)) });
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

export type OptimalTeam = { picks: { userId: string; name: string }[]; coverage: number };

/**
 * The team of at most `slots` people with the highest possible coverage, or
 * null when there are too many open seats to search exactly.
 *
 * Pruning keeps the answer exact: if at least `slots` other people are at
 * least as good on every requirement, any team using this person can swap
 * them for one of those without losing coverage, so they are never needed.
 */
export function optimalTeam(ctx: TeamContext, candidates: readonly Candidate[], slots: number): OptimalTeam | null {
  if (slots > MAX_EXACT_SLOTS) return null;
  const requirements = normaliseRequirements(ctx.requirements);
  const total = requirements.reduce((s, r) => s + r.weight, 0) || 1;
  const base = coverageOf(requirements, ctx.members, ctx);
  const start = requirements.map((r) => base.get(r.slug) ?? 0);
  const value = (cov: readonly number[]) => cov.reduce((s, c, i) => s + requirements[i].weight * c, 0) / total;

  const people = [...candidates]
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .map((c) => {
      const own = coverageOf(requirements, [c], ctx);
      return { userId: c.userId, name: c.name, cov: requirements.map((r) => own.get(r.slug) ?? 0) };
    })
    .filter((p) => p.cov.some((c, i) => c > start[i]));
  const pool = people.filter((p, i) => {
    let better = 0;
    for (let j = 0; j < people.length && better < slots; j++) {
      if (j === i) continue;
      const q = people[j].cov;
      const atLeast = q.every((c, k) => c >= p.cov[k]);
      if (atLeast && (j < i || q.some((c, k) => c > p.cov[k]))) better++;
    }
    return better < slots;
  });

  let best = { team: [] as number[], value: value(start) };
  const search = (from: number, team: number[], cov: readonly number[]) => {
    const v = value(cov);
    if (v > best.value + 1e-9) best = { team, value: v };
    if (team.length === slots || best.value >= 1 - 1e-9) return;
    for (let i = from; i < pool.length; i++) {
      search(i + 1, [...team, i], cov.map((c, k) => Math.max(c, pool[i].cov[k])));
    }
  };
  search(0, [], start);
  return {
    picks: best.team.map((i) => ({ userId: pool[i].userId, name: pool[i].name })),
    coverage: Math.round(100 * best.value),
  };
}

/** One line on why a ranked person isn't among the picks. Null for the picks themselves. */
export function whyNotPicked(rec: Recommendation, candidate: Candidate, ctx: TeamContext, plan: TeamPlan, slots: number): string | null {
  if (plan.picks.some((p) => p.userId === rec.userId)) return null;
  if (slots === 0) return "Your team has no open seat.";
  const requirements = normaliseRequirements(ctx.requirements);
  const covered = new Map(plan.requirements.map((r) => [r.slug, r.after]));
  const own = coverageOf(requirements, [candidate], ctx);
  const total = requirements.reduce((s, r) => s + r.weight, 0) || 1;
  const left = Math.round((100 * requirements.reduce((s, r) => s + r.weight * Math.max(0, own.get(r.slug)! - covered.get(r.slug)!), 0)) / total);
  if (left === 0) return `The picks already cover ${rec.matched.map((m) => m.name).join(", ")}.`;
  if (rec.breakdown.availability === 0) return "Their free days don't overlap with the team's.";
  const last = plan.picks[plan.picks.length - 1];
  return last
    ? `Would add ${left} more ${left === 1 ? "point" : "points"} of coverage, but the seats went to people who rank higher overall (last pick: +${last.coverageGain}).`
    : `Would add ${left} ${left === 1 ? "point" : "points"} of coverage.`;
}
