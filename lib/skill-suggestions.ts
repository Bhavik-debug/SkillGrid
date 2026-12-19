// "Found in your evidence" suggestions for the skill picker (spec 4.3).
// Pure, so the picker can re-rank in the browser as skills are added.

import type { GithubEvidenceSkill, ResumeEvidenceSkill } from "@/lib/skill-grid";

/** What the picker needs to know about a user's evidence. Plain JSON (crosses the server-action boundary). */
export type EvidenceSnapshot = {
  github: GithubEvidenceSkill[];
  resume: ResumeEvidenceSkill[];
  names: Record<string, string>;
};

export type SkillSuggestion = {
  slug: string;
  name: string;
  sources: ("github" | "resume")[];
  strength: number;
  /** Name of the skill on the resume that implies this one, when nothing else backs it. */
  impliedBy?: string;
};

// A resume-only skill ranks like a GitHub level-3 one -- the same cell
// strength the Resume column gives it on the grid.
const RESUME_STRENGTH = 3;
const IMPLIED_STRENGTH = 2;

export function rankSuggestions(evidence: EvidenceSnapshot, owned: ReadonlySet<string>): SkillSuggestion[] {
  const bySlug = new Map<string, SkillSuggestion>();
  for (const { slug, level } of evidence.github) {
    bySlug.set(slug, { slug, name: evidence.names[slug] ?? "", sources: ["github"], strength: level });
  }
  for (const { slug, impliedBy } of evidence.resume) {
    const existing = bySlug.get(slug);
    if (existing) {
      existing.sources.push("resume");
      existing.strength += 1;
    } else {
      bySlug.set(slug, { slug, name: evidence.names[slug] ?? "", sources: ["resume"], strength: impliedBy ? IMPLIED_STRENGTH : RESUME_STRENGTH, ...(impliedBy ? { impliedBy: evidence.names[impliedBy] ?? impliedBy } : {}) });
    }
  }
  return [...bySlug.values()]
    .filter((s) => s.name && !owned.has(s.slug))
    .sort((a, b) => b.strength - a.strength || a.name.localeCompare(b.name));
}
