import { describe, expect, it } from "vitest";

import { extractResumeEvidence } from "@/lib/resume-matcher";
import { IMPLICATIONS, impliedSkills } from "@/lib/skill-implications";
import { SEED_SKILLS } from "@/prisma/seed-data/skills";

describe("skill implications", () => {
  it("only names catalog skills", () => {
    const slugs = new Set(SEED_SKILLS.map((s) => s.slug));
    const used = Object.entries(IMPLICATIONS).flatMap(([from, to]) => [from, ...to]);
    expect(used.filter((s) => !slugs.has(s))).toEqual([]);
  });

  it("is closed: what an implied skill implies is listed too", () => {
    const missing: string[] = [];
    for (const [from, to] of Object.entries(IMPLICATIONS)) {
      for (const t of to) for (const tt of IMPLICATIONS[t] ?? []) if (!to.includes(tt) && tt !== from) missing.push(`${from} -> ${t} -> ${tt}`);
    }
    expect(missing).toEqual([]);
  });

  it("doesn't repeat a skill that was named", () => {
    expect(impliedSkills(["fastapi", "python"])).toEqual([]);
    expect(impliedSkills(["fastapi"])).toEqual([{ slug: "python", impliedBy: "fastapi" }]);
  });

  it("gives resume evidence a page, and implied skills half the confidence", () => {
    const catalog = SEED_SKILLS.filter((s) => ["fastapi", "python"].includes(s.slug)).map((s) => ({
      slug: s.slug,
      name: s.name,
      aliases: s.aliases ?? [],
      strictMatch: s.strictMatch ?? false,
    }));
    const found = extractResumeEvidence(["Jane Doe\nEducation", "Projects\nBuilt an API with FastAPI"], catalog);
    expect(found).toEqual([
      expect.objectContaining({ slug: "fastapi", page: 2, confidence: 0.8, snippet: "Built an API with FastAPI" }),
      expect.objectContaining({ slug: "python", page: 2, confidence: 0.4, impliedBy: "fastapi" }),
    ]);
  });
});
