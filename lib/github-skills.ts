// Turns a GitHub account's repos into skill evidence (spec 4.1). Pure --
// lib/github.ts does the API calls and catalog lookups around it.

import type { GithubSkillLevel } from "@/lib/skill-grid";

export const MAX_REPOS_FOR_LANGUAGES = 30;

// Build/config files linguist reports as languages but nobody lists as a
// skill. CMake and Dockerfile stay: both map to real skills.
export const IGNORED_LANGUAGES: ReadonlySet<string> = new Set(["Makefile", "Batchfile", "Procfile", "Roff"]);

// A language must be at least this share of some repo's code, or appear
// in two or more repos, so one stray script doesn't become a skill.
const MIN_REPO_SHARE = 0.01;

export type RepoSummary = { name: string; pushedAt: string; topics: string[] };
export type RepoLanguageBytes = Record<string, number>;
export type LanguageStat = { language: string; bytes: number; repos: number };

export function recentRepos(repos: readonly RepoSummary[], limit = MAX_REPOS_FOR_LANGUAGES): RepoSummary[] {
  return [...repos].sort((a, b) => b.pushedAt.localeCompare(a.pushedAt)).slice(0, limit);
}

export function qualifyLanguages(perRepo: readonly RepoLanguageBytes[]): LanguageStat[] {
  const stats = new Map<string, { bytes: number; repos: number; bigSomewhere: boolean }>();
  for (const repo of perRepo) {
    const total = Object.values(repo).reduce((sum, bytes) => sum + bytes, 0);
    if (total <= 0) continue;
    for (const [language, bytes] of Object.entries(repo)) {
      if (IGNORED_LANGUAGES.has(language) || bytes <= 0) continue;
      const s = stats.get(language) ?? { bytes: 0, repos: 0, bigSomewhere: false };
      s.bytes += bytes;
      s.repos += 1;
      if (bytes / total >= MIN_REPO_SHARE) s.bigSomewhere = true;
      stats.set(language, s);
    }
  }
  return [...stats.entries()]
    .filter(([, s]) => s.bigSomewhere || s.repos >= 2)
    .map(([language, s]) => ({ language, bytes: s.bytes, repos: s.repos }))
    .sort((a, b) => b.bytes - a.bytes || a.language.localeCompare(b.language));
}

/** Recorded with GitHub evidence. Bump when the mapping or the formula changes. */
export const GITHUB_EXTRACTOR_VERSION = "github/3";

/** One repository counted towards a skill. */
export type GithubSkillSource = { repo: string; bytes?: number; pushedAt: string; via: "language" | "topic" };

export type GithubSkill = {
  slug: string;
  level: GithubSkillLevel;
  /** Share of the GitHub points earned, 0..1. Present from payload v3 on. */
  strength?: number;
  bytes?: number;
  repos: number;
  via: ("language" | "topic")[];
  sources?: GithubSkillSource[];
};

const MONTH_MS = 30.44 * 24 * 60 * 60 * 1000;

/** 1 for work pushed in the last 6 months, falling steadily to 0.5 at 3 years. Old work never drops to nothing. */
export function recencyFactor(pushedAt: string, now: Date): number {
  const t = Date.parse(pushedAt);
  if (Number.isNaN(t)) return 0.5;
  const months = (now.getTime() - t) / MONTH_MS;
  if (months <= 6) return 1;
  return Math.max(0.5, 1 - (0.5 * (months - 6)) / 30);
}

/**
 * How much of the 45 GitHub points a skill earns, 0..1:
 *   0.3 for being there at all,
 *   up to 0.42 for its share of all the code (full at 40% of the bytes; the
 *     square root keeps a solid second language from looking like nothing),
 *   up to 0.28 for the number of repositories (full at 4),
 *   then the recency factor of the most recently pushed one.
 * A topic without any matching language bytes stops at 0.6: it is a label
 * the owner typed, not code.
 */
export function githubStrength(e: { share: number; repos: number; topicOnly: boolean; recency: number }): number {
  const breadth = Math.min(1, e.repos / 4);
  const base = e.topicOnly ? 0.3 + 0.3 * breadth : 0.3 + 0.42 * Math.sqrt(Math.min(1, e.share / 0.4)) + 0.28 * breadth;
  return Math.round(Math.min(1, base) * e.recency * 1000) / 1000;
}

/** Grid level for a strength, so the cell and the points can't disagree. */
export function strengthLevel(strength: number): GithubSkillLevel {
  if (strength >= 0.75) return 4;
  return strength >= 0.5 ? 3 : 2;
}

/**
 * Skills from every contributing repository. `resolve` maps a language or
 * topic to a catalog slug, or null to skip it.
 */
export function githubSkillsFromRepos(
  repos: readonly { name: string; pushedAt: string; topics: readonly string[]; languages: RepoLanguageBytes }[],
  resolve: { language: (name: string) => string | null; topic: (name: string) => string | null },
  now: Date = new Date(),
): GithubSkill[] {
  const qualified = new Set(qualifyLanguages(repos.map((r) => r.languages)).map((l) => l.language));
  const bySlug = new Map<string, Map<string, GithubSkillSource>>();
  let totalBytes = 0;

  const add = (slug: string, source: GithubSkillSource) => {
    const sources = bySlug.get(slug) ?? new Map<string, GithubSkillSource>();
    const prev = sources.get(source.repo);
    // Two languages can map to one skill; a topic adds nothing to a repo already counted by language.
    if (!prev) sources.set(source.repo, source);
    else if (source.via === "language") sources.set(source.repo, { ...source, bytes: (prev.bytes ?? 0) + (source.bytes ?? 0) });
    bySlug.set(slug, sources);
  };

  for (const repo of repos) {
    for (const [language, bytes] of Object.entries(repo.languages)) {
      if (!qualified.has(language) || bytes <= 0) continue;
      const slug = resolve.language(language);
      if (!slug) continue;
      totalBytes += bytes;
      add(slug, { repo: repo.name, bytes, pushedAt: repo.pushedAt, via: "language" });
    }
  }
  for (const repo of repos) {
    for (const topic of new Set(repo.topics.map((t) => t.toLowerCase()))) {
      const slug = resolve.topic(topic);
      if (slug) add(slug, { repo: repo.name, pushedAt: repo.pushedAt, via: "topic" });
    }
  }

  return [...bySlug]
    .map(([slug, map]): GithubSkill => {
      const sources = [...map.values()].sort((a, b) => b.pushedAt.localeCompare(a.pushedAt) || a.repo.localeCompare(b.repo));
      const bytes = sources.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
      const strength = githubStrength({
        share: totalBytes > 0 ? bytes / totalBytes : 0,
        repos: sources.length,
        topicOnly: bytes === 0,
        recency: recencyFactor(sources[0].pushedAt, now),
      });
      return {
        slug,
        level: strengthLevel(strength),
        strength,
        ...(bytes > 0 ? { bytes } : {}),
        repos: sources.length,
        via: (["language", "topic"] as const).filter((v) => sources.some((r) => r.via === v)),
        sources,
      };
    })
    .sort((a, b) => b.strength! - a.strength! || a.slug.localeCompare(b.slug));
}
