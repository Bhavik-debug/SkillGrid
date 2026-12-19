// Pure rules and aggregation for post-hackathon peer feedback. No DB access.

import type { GithubSkillLevel } from "@/lib/skill-grid";
import type { SkillRatingLevel } from "@/lib/skills";

export const DEFAULT_FEEDBACK_WINDOW_DAYS = 30;
export const MAX_SKILLS_PER_TEAMMATE = 10;
export const MAX_COMMENT_LENGTH = 500;

export const PEER_RATINGS = [1, 2, 3, 4, 5] as const;
export type PeerRating = (typeof PEER_RATINGS)[number];

/** What each rating means, shown while rating and wherever a rating is displayed. */
export const PEER_RATING_LABELS: Record<PeerRating, string> = {
  1: "Needed a lot of help",
  2: "Learning",
  3: "Capable",
  4: "Strong",
  5: "Outstanding",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days feedback stays open after a hackathon ends (FEEDBACK_WINDOW_DAYS, 1-180, default 30). */
export function feedbackWindowDays(): number {
  const n = Number(process.env.FEEDBACK_WINDOW_DAYS);
  return Number.isInteger(n) && n >= 1 && n <= 180 ? n : DEFAULT_FEEDBACK_WINDOW_DAYS;
}

export function feedbackClosesAt(endsAt: Date, days = feedbackWindowDays()): Date {
  return new Date(endsAt.getTime() + days * DAY_MS);
}

/** The window opens at `endsAt` and closes feedbackWindowDays() later. */
export function feedbackWindow(endsAt: Date, now: Date, days = feedbackWindowDays()): "not-open" | "open" | "closed" {
  if (now < endsAt) return "not-open";
  return now >= feedbackClosesAt(endsAt, days) ? "closed" : "open";
}

/** Coarse band of a rating, for the stored `level` column and the grid. */
export function ratingToLevel(rating: number): SkillRatingLevel {
  if (rating >= 4) return "ADVANCED";
  return rating >= 3 ? "INTERMEDIATE" : "BEGINNER";
}

function gridLevel(mean: number): GithubSkillLevel {
  if (mean >= 4) return 4;
  return mean >= 3 ? 3 : 2;
}

export type FeedbackInput = { ratings: { slug: string; rating: number }[]; comment?: string | null };
export type ParsedFeedback = { ratings: { slug: string; rating: PeerRating }[]; comment: string | null };

/**
 * Checks what schemas can't: each skill once, and only skills the teammate
 * has on their profile (`allowedSlugs`).
 */
export function parseFeedbackInput(
  input: FeedbackInput,
  allowedSlugs: ReadonlySet<string>,
): { ok: true; value: ParsedFeedback } | { ok: false; error: string } {
  if (input.ratings.length === 0) return { ok: false, error: "Rate at least one skill." };
  if (input.ratings.length > MAX_SKILLS_PER_TEAMMATE) {
    return { ok: false, error: `You can rate at most ${MAX_SKILLS_PER_TEAMMATE} skills per teammate.` };
  }
  const seen = new Set<string>();
  const ratings: ParsedFeedback["ratings"] = [];
  for (const { slug, rating } of input.ratings) {
    if (!allowedSlugs.has(slug)) return { ok: false, error: "You can only rate skills your teammate has listed." };
    if (!(PEER_RATINGS as readonly number[]).includes(rating)) return { ok: false, error: "Pick a rating from 1 to 5 for each skill." };
    if (seen.has(slug)) return { ok: false, error: "Each skill can be rated only once." };
    seen.add(slug);
    ratings.push({ slug, rating: rating as PeerRating });
  }
  const comment = cleanComment(input.comment);
  if (comment && comment.length > MAX_COMMENT_LENGTH) {
    return { ok: false, error: `Comments can be at most ${MAX_COMMENT_LENGTH} characters.` };
  }
  return { ok: true, value: { ratings, comment } };
}

/** Plain text only: control characters go, runs of blank space collapse, empty becomes null. */
export function cleanComment(raw: string | null | undefined): string | null {
  const text = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

export type PeerEvidencePayload = {
  version: 2;
  verified: true;
  skills: { slug: string; level: GithubSkillLevel; rating: number; raters: number }[];
};

/**
 * Per slug (sorted): the mean rating and the number of distinct raters. A
 * teammate who rated the same skill after two hackathons is averaged with
 * themselves first, so nobody counts twice.
 */
export function aggregatePeerEvidence(rows: readonly { slug: string; rating: number; raterKey: string }[]): PeerEvidencePayload {
  const bySlug = new Map<string, Map<string, number[]>>();
  for (const r of rows) {
    const raters = bySlug.get(r.slug) ?? new Map<string, number[]>();
    raters.set(r.raterKey, [...(raters.get(r.raterKey) ?? []), r.rating]);
    bySlug.set(r.slug, raters);
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const skills = [...bySlug.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([slug, raters]) => {
      const rating = Math.round(mean([...raters.values()].map(mean)) * 100) / 100;
      return { slug, level: gridLevel(rating), rating, raters: raters.size };
    });
  return { version: 2, verified: true, skills };
}
