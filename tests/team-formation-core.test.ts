import { describe, expect, it } from "vitest";

import {
  availabilityOverlap,
  coverageOf,
  normaliseRequirements,
  optimalTeam,
  personCoverage,
  planTeam,
  rankCandidates,
  skillCoverage,
  weightedCoverage,
  whyNotPicked,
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

describe("self-only claims", () => {
  it("count for half unless the caller asks for full credit", () => {
    const claim = { slug: "react", score: 60, verified: false, selfOnly: true };
    expect(personCoverage(claim)).toBe(0.5);
    expect(personCoverage(claim, { fullSelfCredit: true })).toBe(1);
    expect(personCoverage({ ...claim, selfOnly: false })).toBe(1);
    expect(personCoverage({ ...claim, selfOnly: false }, { target: 100 })).toBe(0.6);
  });
  it("ranks evidence above an equal claim", () => {
    const claimer = cand("a", [["react", 50]]);
    claimer.skills = [{ ...claimer.skills[0], selfOnly: true }];
    const ranked = rankCandidates({ requirements: [req("react")], members: [] }, [claimer, cand("b", [["react", 50]])]);
    expect(ranked.map((r) => r.userId)).toEqual(["b", "a"]);
    expect(ranked[1].reasons.join(" ")).toContain("counts for half");
  });
});

describe("optimalTeam", () => {
  const ctx = { requirements: [req("a", 1), req("b", 1), req("c", 1), req("d", 1)], members: [] };

  it("beats greedy on the textbook trap", () => {
    // Greedy takes the generalist first and then can't complete the set with one seat.
    const pool = [cand("gen", [["a", 60], ["b", 40], ["c", 60]]), cand("left", [["a", 60], ["b", 60]]), cand("right", [["c", 60], ["d", 60]])];
    const greedy = planTeam(ctx, pool, 2);
    const best = optimalTeam(ctx, pool, 2)!;
    expect(greedy.picks[0].userId).toBe("gen");
    expect(best.coverage).toBe(100);
    expect(best.picks.map((p) => p.userId).sort()).toEqual(["left", "right"]);
    expect(greedy.coverageAfter).toBeLessThan(best.coverage);
  });

  it("matches brute force and is never below greedy, on random pools", () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 60; round++) {
      const pool = Array.from({ length: 9 }, (_, i) =>
        cand(`u${i}`, ctx.requirements.filter(() => rnd() < 0.5).map((r): [string, number] => [r.slug, Math.round(rnd() * 80)])),
      );
      const slots = 1 + (round % 3);
      const combos = (from: number, left: number): Candidate[][] =>
        left === 0 ? [[]] : [[], ...pool.slice(from).flatMap((p, i) => combos(from + i + 1, left - 1).map((c) => [p, ...c]))];
      const brute = Math.max(...combos(0, slots).map((c) => Math.round(100 * weightedCoverage(ctx.requirements, coverageOf(ctx.requirements, c)))));
      const best = optimalTeam(ctx, pool, slots)!;
      expect(best.coverage).toBe(brute);
      expect(best.picks.length).toBeLessThanOrEqual(slots);
      expect(best.coverage).toBeGreaterThanOrEqual(planTeam(ctx, pool, slots).coverageAfter);
    }
  });

  it("gives up honestly on more seats than it can search, and handles none", () => {
    expect(optimalTeam(ctx, [cand("x", [["a", 60]])], 4)).toBeNull();
    expect(optimalTeam(ctx, [cand("x", [["a", 60]])], 0)).toEqual({ picks: [], coverage: 0 });
  });

  it("searches 2,000 candidates for 3 seats quickly", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pool = Array.from({ length: 2000 }, (_, i) => cand(`u${i}`, ctx.requirements.map((r): [string, number] => [r.slug, Math.round(rnd() * 59)])));
    const t = performance.now();
    optimalTeam(ctx, pool, 3);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe("whyNotPicked", () => {
  const ctx = { requirements: [req("a"), req("b")], members: [] };
  const strong = cand("strong", [["a", 60]]);
  const same = cand("weak", [["a", 50]]);
  const other = cand("other", [["b", 20]]);
  const why = (c: Candidate, slots: number) => {
    const pool = [strong, same, other];
    const rec = rankCandidates(ctx, pool).find((r) => r.userId === c.userId)!;
    return whyNotPicked(rec, c, ctx, planTeam(ctx, pool, slots), slots);
  };
  it("explains each case, and nothing for the picks", () => {
    expect(why(strong, 1)).toBeNull();
    expect(why(same, 1)).toBe("The picks already cover A.");
    expect(why(other, 1)).toMatch(/Would add \d+ more points of coverage/);
    expect(why(strong, 0)).toBe("Your team has no open seat.");
  });
});
