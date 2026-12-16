import { describe, expect, it } from "vitest";

import {
  githubSkillsFromRepos,
  githubStrength,
  qualifyLanguages,
  recencyFactor,
  recentRepos,
  strengthLevel,
} from "@/lib/github-skills";

describe("qualifyLanguages", () => {
  it("keeps languages at >= 1% of a repo or in >= 2 repos, and ignores build noise", () => {
    expect(
      qualifyLanguages([
        { TypeScript: 9000, CSS: 50, Makefile: 900 },
        { Python: 1000 },
        { Shell: 5, Python: 995 },
      ]),
    ).toEqual([
      { language: "TypeScript", bytes: 9000, repos: 1 },
      { language: "Python", bytes: 1995, repos: 2 },
    ]);
  });

  it("keeps a language that is small everywhere but in two repos", () => {
    expect(qualifyLanguages([{ Go: 10000, Shell: 5 }, { Rust: 10000, Shell: 5 }]).map((l) => l.language)).toContain("Shell");
  });

  it("handles no repos and empty repos (Review Focus 2)", () => {
    expect(qualifyLanguages([])).toEqual([]);
    expect(qualifyLanguages([{}, {}])).toEqual([]);
  });
});

describe("recentRepos", () => {
  it("keeps the most recently pushed repos", () => {
    const repos = [
      { name: "old", pushedAt: "2024-01-01T00:00:00Z", topics: [] },
      { name: "new", pushedAt: "2026-01-01T00:00:00Z", topics: [] },
      { name: "mid", pushedAt: "2025-01-01T00:00:00Z", topics: [] },
    ];
    expect(recentRepos(repos, 2).map((r) => r.name)).toEqual(["new", "mid"]);
  });
});

const NOW = new Date("2026-12-01T00:00:00Z");
const monthsAgo = (n: number) => new Date(NOW.getTime() - n * 30.44 * 24 * 60 * 60 * 1000).toISOString();

describe("recencyFactor", () => {
  it("is full for six months, fades to half at three years, and never below", () => {
    expect(recencyFactor(monthsAgo(0), NOW)).toBe(1);
    expect(recencyFactor(monthsAgo(6), NOW)).toBe(1);
    expect(recencyFactor(monthsAgo(21), NOW)).toBeCloseTo(0.75, 2);
    expect(recencyFactor(monthsAgo(36), NOW)).toBeCloseTo(0.5, 2);
    expect(recencyFactor(monthsAgo(120), NOW)).toBe(0.5);
    expect(recencyFactor("not a date", NOW)).toBe(0.5);
  });
});

describe("githubStrength", () => {
  const base = { share: 0.1, repos: 1, topicOnly: false, recency: 1 };
  it("never falls when share, repositories or recency rise, and stays in 0..1", () => {
    const shares = [0, 0.01, 0.1, 0.2, 0.4, 0.8, 1].map((share) => githubStrength({ ...base, share }));
    const repos = [1, 2, 3, 4, 50].map((n) => githubStrength({ ...base, repos: n }));
    const recency = [0.5, 0.7, 1].map((n) => githubStrength({ ...base, recency: n }));
    for (const xs of [shares, repos, recency]) {
      expect(xs).toEqual([...xs].sort((x, y) => x - y));
      for (const x of xs) expect(x).toBeGreaterThan(0);
      for (const x of xs) expect(x).toBeLessThanOrEqual(1);
    }
    expect(githubStrength({ share: 1, repos: 4, topicOnly: false, recency: 1 })).toBe(1);
  });
  it("caps a topic label without code at 0.6", () => {
    expect(githubStrength({ share: 0, repos: 100, topicOnly: true, recency: 1 })).toBe(0.6);
  });
  it("maps onto grid levels", () => {
    expect([0.3, 0.49, 0.5, 0.74, 0.75, 1].map(strengthLevel)).toEqual([2, 2, 3, 3, 4, 4]);
  });
});

describe("githubSkillsFromRepos", () => {
  const slugs: Record<string, string> = { TypeScript: "typescript", TSX: "typescript", Python: "python", react: "react", python: "python" };
  const resolve = { language: (n: string) => slugs[n] ?? null, topic: (n: string) => slugs[n] ?? null };
  const repo = (name: string, languages: Record<string, number>, topics: string[] = [], pushedAt = monthsAgo(1)) => ({ name, pushedAt, topics, languages });

  it("records every contributing repository", () => {
    const [ts, react] = githubSkillsFromRepos(
      [repo("web", { TypeScript: 8000, Makefile: 900 }, ["React", "react"], monthsAgo(1)), repo("api", { TypeScript: 2000 }, [], monthsAgo(2))],
      resolve,
      NOW,
    );
    expect(ts).toMatchObject({ slug: "typescript", bytes: 10000, repos: 2, via: ["language"], level: 4 });
    expect(ts.sources).toEqual([
      { repo: "web", bytes: 8000, pushedAt: monthsAgo(1), via: "language" },
      { repo: "api", bytes: 2000, pushedAt: monthsAgo(2), via: "language" },
    ]);
    // The topic appears twice in different case but is one repository.
    expect(react).toMatchObject({ slug: "react", repos: 1, via: ["topic"] });
    expect(react.strength).toBeLessThan(ts.strength!);
  });
  it("counts a repository once when a topic and a language name the same skill", () => {
    const [py] = githubSkillsFromRepos([repo("ml", { Python: 500 }, ["python"])], resolve, NOW);
    expect(py).toMatchObject({ slug: "python", repos: 1, bytes: 500, via: ["language"] });
  });
  it("skips languages and topics outside the catalog", () => {
    expect(githubSkillsFromRepos([repo("x", { Brainfuck: 100 }, ["hackathon"])], resolve, NOW)).toEqual([]);
  });
  it("returns nothing for an account with no evidence (Review Focus 2)", () => {
    expect(githubSkillsFromRepos([], resolve, NOW)).toEqual([]);
    expect(githubSkillsFromRepos([repo("empty", {})], resolve, NOW)).toEqual([]);
  });
});
