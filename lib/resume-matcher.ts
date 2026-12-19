// Matches resume text against the whole skill catalog (spec 4.2). Pure:
// lib/resume-parser.ts passes in the cached catalog.

import type { CatalogSkill } from "@/lib/skill-catalog-core";
import { impliedSkills } from "@/lib/skill-implications";

/** Recorded with every extracted skill. Bump when matching rules change. */
export const RESUME_EXTRACTOR_VERSION = "resume/3";

export type MatchableSkill = Pick<CatalogSkill, "slug" | "name" | "aliases" | "strictMatch">;

// Lines that end a Skills section. Kept separate from the integrity
// check's SECTION_HEADERS (lib/resume-parser.ts) so widening this list
// doesn't make the "is this a resume?" check easier to pass.
const SECTION_END_HEADERS = [
  "experience",
  "work experience",
  "education",
  "projects",
  "summary",
  "objective",
  "certifications",
  "achievements",
  "awards",
  "publications",
  "interests",
  "hobbies",
  "extracurricular activities",
  "positions of responsibility",
  "relevant coursework",
  "coursework",
];

const SKILLS_HEADING = /^\s*(technical\s+)?skills\b\s*:?/i;

/** Each line of the text, flagged when it sits in a "Skills" / "Technical Skills" section (heading line included). */
export function linesWithSection(text: string): { line: string; inSection: boolean; content: string }[] {
  const out: { line: string; inSection: boolean; content: string }[] = [];
  let inSection = false;
  for (const line of text.split(/\r?\n/)) {
    const heading = line.trim().toLowerCase().replace(/[:\s]+$/, "");
    if (SKILLS_HEADING.test(line)) {
      inSection = true;
      out.push({ line, inSection: true, content: line.replace(SKILLS_HEADING, "") });
      continue;
    }
    if (inSection && SECTION_END_HEADERS.includes(heading)) {
      inSection = false;
      out.push({ line, inSection: false, content: line });
      continue;
    }
    out.push({ line, inSection, content: line });
  }
  return out;
}

/** The text under any "Skills" / "Technical Skills" heading (including an inline "Skills: a, b"). */
export function skillsSectionText(text: string): string {
  return linesWithSection(text)
    .filter((l) => l.inSection)
    .map((l) => l.content)
    .join("\n");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Boundaries: not preceded by a letter/digit or ".", not followed by a
// letter/digit or + or # -- so "java" misses "javascript", "git" misses
// "digital", "JS" misses "Node.js", "C" misses "C++"/"C#", and ".NET"
// misses "ASP.NET". Built with new RegExp because lookbehind needs ES2018
// and tsconfig targets ES2017.
function termPattern(term: string, caseSensitive: boolean): RegExp {
  return new RegExp(`(?<![A-Za-z0-9.])${escapeRegExp(term)}(?![A-Za-z0-9+#])`, caseSensitive ? "" : "i");
}

// Aliases that help someone find a skill in the search box but don't show they
// have it. Nearly every resume has a GitHub link; that isn't a claim to know Git.
const SEARCH_ONLY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  git: ["github", "gitlab", "bitbucket"],
};

function matchTerms(skill: MatchableSkill): string[] {
  const skip = SEARCH_ONLY_ALIASES[skill.slug] ?? [];
  return [skill.name, ...skill.aliases].map((t) => t.trim()).filter((t) => t && !skip.includes(t.toLowerCase()));
}

// Lowercase on purpose: "Docker.In 2024" is a missing space, not a domain.
const HOST = "(?:[a-z0-9-]+\\.)+(?:com|org|io|dev|app|in|me|co|ai|edu|gov|xyz|tech|page|site|info|sh)(?![A-Za-z0-9-])";
const ADDRESS = new RegExp(
  [
    "[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+", // email
    "(?:https?|ftp):\\/\\/[^\\s<>()]+",
    "\\bwww\\.[^\\s<>()]+",
    `(?<![\\w.@/-])${HOST}(?:\\/[^\\s<>(),;]*)?`,
  ].join("|"),
  "g",
);

/**
 * Blanks out email addresses and links, so "github.com/react-fan" isn't read as
 * a skill. Same length as before, so line numbers still line up. A skill whose
 * own name looks like a domain (Socket.io) is left alone.
 */
export function withoutAddresses(text: string, catalog: readonly MatchableSkill[]): string {
  const names = new Set(catalog.flatMap((s) => [s.name, ...s.aliases]).map((t) => t.trim().toLowerCase()));
  return text.replace(ADDRESS, (found) => (names.has(found.split("/")[0].toLowerCase()) ? found : " ".repeat(found.length)));
}

export function matchSkillsInText(raw: string, catalog: readonly MatchableSkill[]): string[] {
  const text = withoutAddresses(raw, catalog);
  const skillsSection = skillsSectionText(text);
  const found: string[] = [];
  for (const skill of catalog) {
    const hit = matchTerms(skill).some((term) => {
      // A lone letter ("C", "R") is only trusted in a list of skills.
      const haystack = term.length === 1 ? skillsSection : text;
      if (!skill.strictMatch) return termPattern(term, false).test(haystack);
      // Case-sensitive, but an ALL-CAPS resume ("REACT", "PYTHON") still counts.
      return termPattern(term, true).test(haystack) || termPattern(term.toUpperCase(), true).test(haystack);
    });
    if (hit) found.push(skill.slug);
  }
  return found;
}

export type SkillMatchEvidence = {
  slug: string;
  /** The resume line the skill was found on, trimmed to 160 chars. */
  snippet: string;
  /** Listed under a Skills heading (an explicit claim) vs. mentioned in prose (e.g. a project). */
  inSkillsSection: boolean;
  /** 0..1. A mention inside a project/experience line is treated as stronger than a bare list entry. */
  confidence: number;
  /** 1-based page of the snippet, when the text came page by page. */
  page?: number;
  /** Set when the resume doesn't name this skill but names one that requires it. */
  impliedBy?: string;
};

/**
 * Same matches as matchSkillsInText, with provenance: where each skill was
 * found. Lets the UI show *why* a skill was extracted, and keeps the
 * extraction auditable instead of an opaque list of slugs.
 * `pageOf` maps a line index of `text` to its page.
 */
export function matchSkillsWithEvidence(
  text: string,
  catalog: readonly MatchableSkill[],
  pageOf?: (line: number) => number,
): SkillMatchEvidence[] {
  const slugs = new Set(matchSkillsInText(text, catalog));
  // Matched without addresses; quoted as written.
  const written = text.split(/\r?\n/);
  const lines = linesWithSection(withoutAddresses(text, catalog))
    .map((l, i) => ({ ...l, i }))
    .filter((l) => l.line.trim());
  const out: SkillMatchEvidence[] = [];
  for (const skill of catalog) {
    if (!slugs.has(skill.slug)) continue;
    const terms = matchTerms(skill);
    const hit = (line: string) =>
      terms.some((t) =>
        skill.strictMatch
          ? termPattern(t, true).test(line) || termPattern(t.toUpperCase(), true).test(line)
          : termPattern(t, false).test(line),
      );
    // Prefer a line outside the skills list: usage in a project is better evidence than a claim.
    const prose = lines.find((l) => !l.inSection && hit(l.line));
    const listed = lines.find((l) => l.inSection && hit(l.line));
    const line = prose ?? listed;
    out.push({
      slug: skill.slug,
      snippet: (line ? written[line.i].trim() : "").slice(0, 160),
      inSkillsSection: !prose && Boolean(listed),
      confidence: prose && listed ? 0.9 : prose ? 0.8 : 0.6,
      ...(pageOf && line ? { page: pageOf(line.i) } : {}),
    });
  }
  return out;
}

/**
 * Everything a resume is evidence for: the skills it names, with page and
 * snippet, then the skills those necessarily involve, at lower confidence.
 */
export function extractResumeEvidence(pages: readonly string[], catalog: readonly MatchableSkill[]): SkillMatchEvidence[] {
  const pageByLine: number[] = [];
  pages.forEach((p, i) => p.split(/\r?\n/).forEach(() => pageByLine.push(i + 1)));
  const named = matchSkillsWithEvidence(pages.join("\n"), catalog, (line) => pageByLine[line] ?? 1);

  const known = new Set(catalog.map((s) => s.slug));
  const bySlug = new Map(named.map((e) => [e.slug, e]));
  const implied = impliedSkills(named.map((e) => e.slug))
    .filter((i) => known.has(i.slug))
    .map(({ slug, impliedBy }) => {
      const from = bySlug.get(impliedBy)!;
      return { ...from, slug, impliedBy, confidence: Math.round(from.confidence * 50) / 100 };
    });
  return [...named, ...implied];
}
