import { describe, expect, it } from "vitest";

import {
  availabilityOverlap,
  coverageOf,
  normaliseRequirements,
  planTeam,
  rankCandidates,
  skillCoverage,
  weightedCoverage,
  type Candidate,
  type Requirement,
} from "@/lib/team-formation-core";

const req = (slug: string, weight = 2): Requirement => ({ slug, name: slug.toUpperCase(), weight });
const cand = (userId: string, skills: [string, number, boolean?][], over: Partial<Candidate> = {}): Candidate => ({
  userId,
  name: userId,
  availability: "BOTH",
  evidenceScore: 50,
  lookingForTeam: false,
  skills: skills.map(([slug, score, verified]) => ({ slug, score, verified: verified ?? false })),
  ...over,
});

describe("coverage primitives", () => {
  it("saturates skill coverage at 60 and ignores non-positive scores", () => {
    expect(skillCoverage(30)).toBe(0.5);
    expect(skillCoverage(60)).toBe(1);
    expect(skillCoverage(95)).toBe(1);
    expect(skillCoverage(0)).toBe(0);
    expect(skillCoverage(-5)).toBe(0);
    expect(skillCoverage(Number.NaN)).toBe(0);
  });

  it("takes the strongest member per requirement and weights the total", () => {
    const reqs = [req("react", 3), req("sql", 1)];
    const cov = coverageOf(reqs, [{ skills: [{ slug: "react", score: 30, verified: false }] }, { skills: [{ slug: "react", score: 60, verified: false }] }]);
    expect(cov.get("react")).toBe(1);
    expect(cov.get("sql")).toBe(0);
    expect(weightedCoverage(reqs, cov)).toBe(0.75);
    expect(weightedCoverage([], new Map())).toBe(1);
  });

  it("dedupes requirements and clamps weights to 1..3", () => {
    expect(normaliseRequirements([req("a", 9), req("a", 1), req("b", 0), req("c", Number.NaN)])).toEqual([
      { slug: "a", name: "A", weight: 3 },
      { slug: "b", name: "B", weight: 1 },
      { slug: "c", name: "C", weight: 1 },
    ]);
  });

  it("treats weekdays vs weekends as no overlap and unknown as neutral", () => {
    expect(availabilityOverlap("WEEKDAYS", "WEEKENDS")).toBe(0);
    expect(availabilityOverlap("WEEKDAYS", "WEEKDAYS")).toBe(1);
    expect(availabilityOverlap("FLEXIBLE", "WEEKENDS")).toBe(1);
    expect(availabilityOverlap(null, "WEEKENDS")).toBe(0.5);
  });
});

describe("rankCandidates", () => {
  const reqs = [req("react"), req("postgresql"), req("docker")];

  it("ranks by marginal coverage, drops irrelevant people, and explains every pick", () => {
    const ranked = rankCandidates({ requirements: reqs, members: [] }, [
      cand("a", [["react", 80, true]]),
      cand("b", [["react", 70], ["postgresql", 70, true]]),
      cand("c", [["rust", 90]]),
    ]);
    expect(ranked.map((r) => r.userId)).toEqual(["b", "a"]);
    const b = ranked[0];
    expect(b.matched.map((m) => m.slug)).toEqual(["postgresql", "react"]);
    expect(b.missing).toEqual([{ slug: "docker", name: "DOCKER" }]);
    expect(b.reasons.join(" ")).toMatch(/Fills gaps/);
    expect(b.reasons.join(" ")).toMatch(/Verified by GitHub or peer feedback: POSTGRESQL/);
    expect(b.reasons.join(" ")).toMatch(/Self-reported or resume only: REACT/);
    expect(b.score).toBeGreaterThan(0);
    expect(b.score).toBeLessThanOrEqual(100);
  });

  it("gives no coverage credit for a skill the team already covers", () => {
    const [r] = rankCandidates(
      { requirements: [req("react")], members: [{ availability: "BOTH", skills: [{ slug: "react", score: 90, verified: true }] }] },
      [cand("x", [["react", 90]])],
    );
    expect(r.breakdown.gain).toBe(0);
    expect(r.reasons[0]).toMatch(/already covers/);
  });

  it("prefers verified evidence and matching availability when coverage ties", () => {
    const members = [{ availability: "WEEKENDS" as const, skills: [] }];
    const ranked = rankCandidates({ requirements: [req("react")], members }, [
      cand("claimed", [["react", 60, false]], { availability: "WEEKDAYS" }),
      cand("verified", [["react", 60, true]], { availability: "WEEKENDS" }),
    ]);
    expect(ranked[0].userId).toBe("verified");
    expect(ranked[1].breakdown.availability).toBe(0);
  });

  it("is deterministic: ties break on userId", () => {
    const pool = [cand("z", [["react", 60]]), cand("m", [["react", 60]]), cand("a", [["react", 60]])];
    const once = rankCandidates({ requirements: [req("react")], members: [] }, pool).map((r) => r.userId);
    const twice = rankCandidates({ requirements: [req("react")], members: [] }, [...pool].reverse()).map((r) => r.userId);
    expect(once).toEqual(["a", "m", "z"]);
    expect(twice).toEqual(once);
  });

  it("returns nothing when there are no requirements or the limit is 0", () => {
    expect(rankCandidates({ requirements: [], members: [] }, [cand("a", [["react", 60]])])).toEqual([]);
    expect(rankCandidates({ requirements: [req("react")], members: [] }, [cand("a", [["react", 60]])], 0)).toEqual([]);
  });
});

describe("planTeam (greedy weighted max-coverage)", () => {
  it("picks complementary people instead of three of the strongest specialist", () => {
    const reqs = [req("react"), req("postgresql"), req("docker")];
    const pool = [
      cand("react1", [["react", 95, true]]),
      cand("react2", [["react", 90, true]]),
      cand("react3", [["react", 85, true]]),
      cand("db", [["postgresql", 60]]),
      cand("ops", [["docker", 60]]),
    ];
    const plan = planTeam({ requirements: reqs, members: [] }, pool, 3);
    expect(plan.picks.map((p) => p.userId).sort()).toEqual(["db", "ops", "react1"]);
    expect(plan.coverageBefore).toBe(0);
    expect(plan.coverageAfter).toBe(100);
    expect(plan.gaps).toEqual([]);
  });

  it("stops early when nobody adds coverage, and reports the remaining gaps", () => {
    const plan = planTeam(
      { requirements: [req("react"), req("kotlin")], members: [{ availability: null, skills: [{ slug: "react", score: 80, verified: true }] }] },
      [cand("dup", [["react", 90]])],
      3,
    );
    expect(plan.picks).toEqual([]);
    expect(plan.coverageBefore).toBe(50);
    expect(plan.gaps).toEqual([{ slug: "kotlin", name: "KOTLIN" }]);
  });

  it("never picks more than the open slots, and handles zero slots", () => {
    const pool = [cand("a", [["x", 60]]), cand("b", [["y", 60]]), cand("c", [["z", 60]])];
    const reqs = [req("x"), req("y"), req("z")];
    expect(planTeam({ requirements: reqs, members: [] }, pool, 2).picks).toHaveLength(2);
    expect(planTeam({ requirements: reqs, members: [] }, pool, 0).picks).toHaveLength(0);
  });

  it("re-scores after each pick, so the second pick fills what the first left", () => {
    const plan = planTeam(
      { requirements: [req("a", 3), req("b", 1)], members: [] },
      [cand("both-weak", [["a", 30], ["b", 30]]), cand("a-strong", [["a", 60]]), cand("b-strong", [["b", 60]])],
      2,
    );
    expect(plan.picks.map((p) => p.userId)).toEqual(["a-strong", "b-strong"]);
  });
});
