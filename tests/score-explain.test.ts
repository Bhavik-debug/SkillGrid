import { describe, expect, it } from "vitest";

import { SOURCE_WEIGHTS, explainSkillScore, skillScore, verificationStatus } from "@/lib/skill-score-core";

const ev = (over: Partial<Parameters<typeof skillScore>[0]> = {}) => ({ slug: "react", self: 0 as const, resume: false, github: 0 as const, peers: 0 as const, ...over });

describe("verificationStatus", () => {
  it("only third-party evidence verifies a skill", () => {
    expect(verificationStatus(ev({ self: 4 }))).toBe("claimed");
    expect(verificationStatus(ev({ self: 4, resume: true }))).toBe("supported");
    expect(verificationStatus(ev({ github: 2 }))).toBe("verified");
  });

  it("needs two teammates: one can't verify a skill alone", () => {
    expect(verificationStatus(ev({ peers: 4, peerRaters: 1 }))).toBe("supported");
    expect(verificationStatus(ev({ peers: 3 }))).toBe("supported"); // evidence from before raters were counted
    expect(verificationStatus(ev({ peers: 2, peerRaters: 2 }))).toBe("verified");
  });
});

describe("explainSkillScore", () => {
  it("breaks the score down per source and agrees with skillScore", () => {
    const e = ev({ self: 4, resume: true, github: 2, peers: 0 });
    const x = explainSkillScore(e);
    expect(x.score).toBe(skillScore(e));
    const bySource = Object.fromEntries(x.contributions.map((c) => [c.source, c.points]));
    expect(bySource).toEqual({ github: 22.5, peers: 0, resume: 20, self: 10 });
    expect(x.contributions.reduce((s, c) => s + c.max, 0)).toBe(100);
    expect(Math.round(x.contributions.reduce((s, c) => s + c.points, 0))).toBe(x.score);
  });

  it("caps an advanced self-rating at the self weight: claims alone can't score high", () => {
    const x = explainSkillScore(ev({ self: 4 }));
    expect(x.score).toBe(SOURCE_WEIGHTS.self);
    expect(x.status).toBe("claimed");
  });
});
