// Derives a user's skills x evidence-sources grid (dashboard, profile and
// the onboarding Review preview) from real data only. Nothing here invents
// evidence: a cell is non-zero only when the corresponding record actually
// names that skill. Pure -- callers load the data.

import type { CellLevel, GridRow } from "@/app/ui/EvidenceGrid";
import { expandLegacySlugs } from "@/lib/skill-normalize";
import type { SkillRatingLevel, UserSkillEntry } from "@/lib/skills";

export const SKILL_GRID_COLUMNS = ["Self", "Resume", "GitHub", "Peers"] as const;
export const SKILL_GRID_SELF_COLUMN = 0;

const SELF_LEVEL: Record<SkillRatingLevel, CellLevel> = {
  BEGINNER: 2,
  INTERMEDIATE: 3,
  ADVANCED: 4,
};

// A resume naming a skill is a single document-level mention: "solid" (3).
const RESUME_LEVEL: CellLevel = 3;
// Not named, only implied by another skill. Scoring gives it half as well.
const IMPLIED_LEVEL: CellLevel = 2;

export type GithubSkillLevel = 2 | 3 | 4;
/** `strength` is the exact 0..1 value behind `level`; payloads before v3 don't have it. */
export type GithubEvidenceSkill = { slug: string; level: GithubSkillLevel; strength?: number };
export type PeerEvidenceSkill = { slug: string; level: GithubSkillLevel; rating?: number; raters?: number };
/** `impliedBy` names the skill on the resume that implies this one. */
export type ResumeEvidenceSkill = { slug: string; impliedBy?: string };

/** Skill slugs from a RESUME EvidenceRecord payload (`extractedSkills`). */
export function resumeSkillsFromPayload(payload: unknown): string[] {
  const list = (payload as { extractedSkills?: unknown } | null)?.extractedSkills;
  if (!Array.isArray(list)) return [];
  return expandLegacySlugs(list.filter((s): s is string => typeof s === "string"));
}

/** Like resumeSkillsFromPayload, keeping which skills were only implied by another. */
export function resumeEvidenceFromPayload(payload: unknown): ResumeEvidenceSkill[] {
  const evidence = (payload as { skillEvidence?: unknown } | null)?.skillEvidence;
  const implied = new Map<string, string>();
  if (Array.isArray(evidence)) {
    for (const e of evidence as { slug?: unknown; impliedBy?: unknown }[]) {
      if (typeof e?.slug === "string" && typeof e.impliedBy === "string") implied.set(e.slug, e.impliedBy);
    }
  }
  return resumeSkillsFromPayload(payload).map((slug) => {
    const by = implied.get(slug);
    return by ? { slug, impliedBy: by } : { slug };
  });
}

function isGithubEvidenceSkill(value: unknown): value is GithubEvidenceSkill {
  const v = value as { slug?: unknown; level?: unknown } | null;
  return typeof v?.slug === "string" && (v.level === 2 || v.level === 3 || v.level === 4);
}

/**
 * Skills from a GITHUB EvidenceRecord payload. Only a verified OAuth
 * connection counts. v3 payloads carry an exact strength per skill and the
 * repositories behind it (lib/github-skills.ts); v2 only a level; v1 payloads (before the open catalog) were a ranked list of language
 * slugs, read here as most-used = 4 and the rest = 3, as the old grid did.
 */
export function githubSkillsFromPayload(payload: unknown): GithubEvidenceSkill[] {
  const p = payload as { verified?: unknown; version?: unknown; skills?: unknown; languages?: unknown } | null;
  if (p?.verified !== true) return [];
  if (p.version === 3 && Array.isArray(p.skills)) {
    return p.skills.filter(isGithubEvidenceSkill).map(({ slug, level, strength }) => ({
      slug,
      level,
      ...(typeof strength === "number" ? { strength } : {}),
    }));
  }
  if (p.version === 2 && Array.isArray(p.skills)) {
    return p.skills.filter(isGithubEvidenceSkill).map(({ slug, level }) => ({ slug, level }));
  }
  if (Array.isArray(p.languages)) {
    return expandLegacySlugs(p.languages.filter((s): s is string => typeof s === "string")).map((slug, i) => ({
      slug,
      level: i === 0 ? 4 : 3,
    }));
  }
  return [];
}

/**
 * Skills from a PEER_FEEDBACK EvidenceRecord payload:
 * v2 `{ skills: [{ slug, level, rating, raters }] }`, or v1 without `rating`.
 * `verified: true` marks a record built from real teammate ratings; whether a
 * skill counts as verified still depends on its raters (skill-score-core).
 */
export function peerSkillsFromPayload(payload: unknown): PeerEvidenceSkill[] {
  const p = payload as { verified?: unknown; version?: unknown; skills?: unknown } | null;
  if (p?.verified !== true || (p.version !== 1 && p.version !== 2) || !Array.isArray(p.skills)) return [];
  return (p.skills.filter(isGithubEvidenceSkill) as PeerEvidenceSkill[]).map(({ slug, level, rating, raters }) => ({
    slug,
    level,
    ...(typeof rating === "number" ? { rating } : {}),
    ...(typeof raters === "number" ? { raters } : {}),
  }));
}

export type SkillGrid = {
  columns: string[];
  selfColumn: number;
  rows: GridRow[];
  /** Skills with at least one non-self (evidence-backed) cell. */
  backedCount: number;
};

export function buildSkillGrid({
  userSkills,
  resumeSkills,
  githubSkills,
  peerSkills = [],
  skillNames,
}: {
  userSkills: readonly UserSkillEntry[];
  resumeSkills: readonly ResumeEvidenceSkill[];
  githubSkills: readonly GithubEvidenceSkill[];
  peerSkills?: readonly PeerEvidenceSkill[];
  /** Names for evidence-only slugs and for `impliedBy`; slugs missing here (and not self-rated) are dropped. */
  skillNames: ReadonlyMap<string, string>;
}): SkillGrid {
  const self = new Map(userSkills.map((s) => [s.slug, s]));
  const resume = new Map(resumeSkills.map((s) => [s.slug, s]));
  const github = new Map(githubSkills.map((s) => [s.slug, s.level]));
  const peer = new Map(peerSkills.map((s) => [s.slug, s.level]));
  const slugs = new Set([...self.keys(), ...resume.keys(), ...github.keys(), ...peer.keys()]);

  const rows = [...slugs]
    .flatMap((slug) => {
      const name = self.get(slug)?.name ?? skillNames.get(slug);
      if (!name) return [];
      const level = self.get(slug)?.level;
      const impliedBy = resume.get(slug)?.impliedBy;
      const cells: CellLevel[] = [
        level ? SELF_LEVEL[level] : 0,
        resume.has(slug) ? (impliedBy ? IMPLIED_LEVEL : RESUME_LEVEL) : 0,
        github.get(slug) ?? 0,
        peer.get(slug) ?? 0,
      ];
      const evidence = cells[1] + cells[2] + cells[3];
      const by = impliedBy && (skillNames.get(impliedBy) ?? self.get(impliedBy)?.name ?? impliedBy);
      return [{ name, cells, notes: by ? { 1: `implied by ${by}` } : undefined, evidence, total: evidence + cells[0] }];
    })
    // Most evidence first, then self-rating, then name.
    .sort((a, b) => b.evidence - a.evidence || b.total - a.total || a.name.localeCompare(b.name));

  return {
    columns: [...SKILL_GRID_COLUMNS],
    selfColumn: SKILL_GRID_SELF_COLUMN,
    rows: rows.map((r) => ({ label: r.name, cells: r.cells, ...(r.notes ? { notes: r.notes } : {}) })),
    backedCount: rows.filter((r) => r.evidence > 0).length,
  };
}
