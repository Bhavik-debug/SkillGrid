// The provenance ledger (SkillEvidence): why a user has points for a skill.
//
// recomputeUserScores() calls syncLedger() inside its transaction, under the
// per-user lock. It works out what the ledger should say now and writes only
// the difference: reasons that changed or went away get supersededAt, new
// ones are added. Rows are never updated otherwise and never deleted, so the
// history of a score can always be reconstructed.

import type { LedgerSource, Prisma } from "@prisma/client";

import { GITHUB_EXTRACTOR_VERSION, type GithubSkill } from "@/lib/github-skills";
import type { SkillMatchEvidence } from "@/lib/resume-matcher";
import { SKILL_RATING_LABELS, type UserSkillEntry } from "@/lib/skills";

export type LedgerRow = {
  slug: string;
  source: LedgerSource;
  sourceRef: string;
  detail: Record<string, unknown>;
  weight: number;
  confidence: number;
  extractorVersion: string;
};

const SELF_WEIGHT = { BEGINNER: 0.5, INTERMEDIATE: 0.75, ADVANCED: 1 } as const;
const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;

export function selfRows(skills: readonly UserSkillEntry[]): LedgerRow[] {
  return skills.map((s) => ({
    slug: s.slug,
    source: "SELF",
    sourceRef: "self",
    detail: { level: s.level, label: SKILL_RATING_LABELS[s.level] },
    weight: SELF_WEIGHT[s.level],
    confidence: 1,
    extractorVersion: "self/1",
  }));
}

/** `ref` is the resume id; `slugs` the skills scoring reads from this payload. */
export function resumeRows(ref: string, payload: unknown, skills: readonly { slug: string; impliedBy?: string }[]): LedgerRow[] {
  const p = (payload ?? {}) as { filename?: string; extractorVersion?: string; skillEvidence?: SkillMatchEvidence[] };
  const found = new Map((Array.isArray(p.skillEvidence) ? p.skillEvidence : []).map((e) => [e.slug, e]));
  return skills.map((s) => {
    const e = found.get(s.slug);
    return {
      slug: s.slug,
      source: "RESUME",
      sourceRef: ref,
      detail: {
        filename: p.filename ?? null,
        snippet: e?.snippet ?? null,
        page: e?.page ?? null,
        ...(s.impliedBy ? { impliedBy: s.impliedBy } : {}),
      },
      weight: s.impliedBy ? 0.5 : 1,
      confidence: round(e?.confidence ?? 0.6),
      extractorVersion: p.extractorVersion ?? "resume/1",
    };
  });
}

/** One row per repository a skill was seen in; older payloads only know the account. */
export function githubRows(payload: unknown, skills: readonly { slug: string; level: number; strength?: number }[]): LedgerRow[] {
  const p = (payload ?? {}) as { username?: string; demo?: boolean; skills?: GithubSkill[] };
  const full = new Map((Array.isArray(p.skills) ? p.skills : []).map((s) => [s.slug, s]));
  const demo = p.demo ? { demo: true } : {};
  return skills.flatMap((s): LedgerRow[] => {
    const strength = s.strength ?? s.level / 4;
    const sources = full.get(s.slug)?.sources ?? [];
    const base = { slug: s.slug, source: "GITHUB" as const, confidence: 1, extractorVersion: sources.length ? GITHUB_EXTRACTOR_VERSION : "github/2" };
    if (sources.length === 0) {
      return [{ ...base, sourceRef: `github:${p.username ?? "account"}`, detail: { ...demo }, weight: round(strength) }];
    }
    const bytes = sources.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
    return sources.map((r) => ({
      ...base,
      sourceRef: r.repo,
      detail: { bytes: r.bytes ?? null, pushedAt: r.pushedAt, via: r.via, ...demo },
      weight: round(strength * (bytes > 0 ? (r.bytes ?? 0) / bytes : 1 / sources.length)),
    }));
  });
}

export function peerRows(rows: readonly { id: string; slug: string; rating: number; hackathon: string }[]): LedgerRow[] {
  return rows.map((r) => ({
    slug: r.slug,
    source: "PEER",
    sourceRef: r.id,
    detail: { rating: r.rating, hackathon: r.hackathon },
    weight: round(r.rating / 5),
    confidence: 1,
    extractorVersion: "peer/2",
  }));
}

/** Key order doesn't survive JSONB, so compare with keys sorted. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${k}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

type CurrentRow = { id: string; skillId: string; source: LedgerSource; sourceRef: string; detail: unknown; weight: number; confidence: number; extractorVersion: string };
export type WantedRow = Omit<LedgerRow, "slug"> & { skillId: string };

const keyOf = (r: { skillId: string; source: string; sourceRef: string }) => `${r.skillId}|${r.source}|${r.sourceRef}`;
const contentOf = (r: { detail: unknown; weight: number; confidence: number; extractorVersion: string }) =>
  `${r.weight}|${r.confidence}|${r.extractorVersion}|${canonical(r.detail)}`;

/** Pure diff: which current rows to supersede and which wanted rows to add. */
export function diffLedger(current: readonly CurrentRow[], wanted: readonly WantedRow[]): { supersede: string[]; add: WantedRow[] } {
  const want = new Map(wanted.map((r) => [keyOf(r), r]));
  const supersede: string[] = [];
  for (const row of current) {
    const w = want.get(keyOf(row));
    if (w && contentOf(w) === contentOf(row)) want.delete(keyOf(row));
    else supersede.push(row.id);
  }
  return { supersede, add: [...want.values()] };
}

export async function syncLedger(tx: Prisma.TransactionClient, userId: string, wanted: readonly WantedRow[]): Promise<{ added: number; superseded: number }> {
  const current = await tx.skillEvidence.findMany({ where: { userId, supersededAt: null } });
  const { supersede, add } = diffLedger(current, wanted);
  if (supersede.length > 0) {
    await tx.skillEvidence.updateMany({ where: { id: { in: supersede } }, data: { supersededAt: new Date() } });
  }
  if (add.length > 0) {
    await tx.skillEvidence.createMany({ data: add.map((r) => ({ ...r, userId, detail: r.detail as Prisma.InputJsonValue })) });
  }
  return { added: add.length, superseded: supersede.length };
}
