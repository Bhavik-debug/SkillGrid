import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_FEEDBACK_WINDOW_DAYS,
  MAX_COMMENT_LENGTH,
  MAX_SKILLS_PER_TEAMMATE,
  aggregatePeerEvidence,
  cleanComment,
  feedbackWindow,
  feedbackWindowDays,
  parseFeedbackInput,
  ratingToLevel,
} from "@/lib/peer-feedback-core";
import { peerSkillsFromPayload } from "@/lib/skill-grid";

const DAY = 24 * 60 * 60 * 1000;
const endsAt = new Date("2026-11-01T10:00:00Z");

afterEach(() => vi.unstubAllEnvs());

describe("feedbackWindow", () => {
  it("is not-open before endsAt, open exactly at it", () => {
    expect(feedbackWindow(endsAt, new Date("2026-11-01T09:59:00Z"))).toBe("not-open");
    expect(feedbackWindow(endsAt, endsAt)).toBe("open");
  });
  it("closes 30 days after the hackathon, to the millisecond", () => {
    expect(DEFAULT_FEEDBACK_WINDOW_DAYS).toBe(30);
    expect(feedbackWindow(endsAt, new Date(endsAt.getTime() + 30 * DAY - 1))).toBe("open");
    expect(feedbackWindow(endsAt, new Date(endsAt.getTime() + 30 * DAY))).toBe("closed");
  });
  it("takes FEEDBACK_WINDOW_DAYS, ignoring nonsense", () => {
    vi.stubEnv("FEEDBACK_WINDOW_DAYS", "7");
    expect(feedbackWindowDays()).toBe(7);
    expect(feedbackWindow(endsAt, new Date(endsAt.getTime() + 7 * DAY))).toBe("closed");
    for (const bad of ["0", "-3", "abc", "1.5", "9999", ""]) {
      vi.stubEnv("FEEDBACK_WINDOW_DAYS", bad);
      expect(feedbackWindowDays()).toBe(30);
    }
  });
});

describe("parseFeedbackInput", () => {
  const slugs = Array.from({ length: 11 }, (_, i) => `s${i}`);
  const allowed = new Set(slugs);
  const one = (slug: string, rating: number) => parseFeedbackInput({ ratings: [{ slug, rating }] }, allowed);

  it("accepts ratings with an optional comment", () => {
    expect(parseFeedbackInput({ ratings: [{ slug: "s1", rating: 5 }], comment: "  Great  work " }, allowed)).toEqual({
      ok: true,
      value: { ratings: [{ slug: "s1", rating: 5 }], comment: "Great work" },
    });
  });
  it("rejects no ratings and more than the maximum", () => {
    expect(parseFeedbackInput({ ratings: [] }, allowed).ok).toBe(false);
    const ratings = slugs.map((slug) => ({ slug, rating: 3 }));
    expect(parseFeedbackInput({ ratings: ratings.slice(0, MAX_SKILLS_PER_TEAMMATE) }, allowed).ok).toBe(true);
    expect(parseFeedbackInput({ ratings }, allowed).ok).toBe(false);
  });
  it("rejects skills the teammate hasn't listed, and the same skill twice", () => {
    expect(one("cobol", 3).ok).toBe(false);
    expect(parseFeedbackInput({ ratings: [{ slug: "s1", rating: 1 }, { slug: "s1", rating: 5 }] }, allowed).ok).toBe(false);
  });
  it("rejects anything but whole ratings from 1 to 5", () => {
    for (const bad of [0, 6, 2.5, -1, Number.NaN]) expect(one("s1", bad).ok).toBe(false);
    for (const good of [1, 2, 3, 4, 5]) expect(one("s1", good).ok).toBe(true);
  });
  it("limits the comment after cleaning it", () => {
    const at = (n: number) => parseFeedbackInput({ ratings: [{ slug: "s1", rating: 3 }], comment: "x".repeat(n) }, allowed).ok;
    expect(at(MAX_COMMENT_LENGTH)).toBe(true);
    expect(at(MAX_COMMENT_LENGTH + 1)).toBe(false);
  });
});

describe("cleanComment", () => {
  it("removes control and direction-override characters, keeps line breaks", () => {
    expect(cleanComment("a\u0000b\u202ec\r\nd")).toBe("a b c\nd");
    expect(cleanComment("one\n\n\n\n\ntwo")).toBe("one\n\ntwo");
  });
  it("turns blank text into null", () => {
    expect(cleanComment(" \n\t ")).toBeNull();
    expect(cleanComment(undefined)).toBeNull();
  });
});

describe("ratingToLevel", () => {
  it("maps the five ratings onto the three bands", () => {
    expect([1, 2, 3, 4, 5].map(ratingToLevel)).toEqual(["BEGINNER", "BEGINNER", "INTERMEDIATE", "ADVANCED", "ADVANCED"]);
  });
});

describe("aggregatePeerEvidence", () => {
  it("takes the mean across distinct raters", () => {
    const out = aggregatePeerEvidence([
      { slug: "react", rating: 2, raterKey: "a" },
      { slug: "react", rating: 5, raterKey: "b" },
      { slug: "react", rating: 4, raterKey: "c" },
    ]);
    expect(out).toEqual({ version: 2, verified: true, skills: [{ slug: "react", level: 3, rating: 3.67, raters: 3 }] });
  });
  it("counts one person once, however many hackathons they rated after", () => {
    const out = aggregatePeerEvidence([
      { slug: "react", rating: 5, raterKey: "a" },
      { slug: "react", rating: 5, raterKey: "a" },
      { slug: "react", rating: 5, raterKey: "a" },
      { slug: "react", rating: 1, raterKey: "b" },
    ]);
    expect(out.skills).toEqual([{ slug: "react", level: 3, rating: 3, raters: 2 }]);
  });
  it("orders by slug, and is empty for no rows", () => {
    const out = aggregatePeerEvidence([
      { slug: "sql", rating: 5, raterKey: "a" },
      { slug: "css", rating: 1, raterKey: "a" },
    ]);
    expect(out.skills.map((s) => s.slug)).toEqual(["css", "sql"]);
    expect(aggregatePeerEvidence([]).skills).toEqual([]);
  });
  it("round-trips through peerSkillsFromPayload", () => {
    const out = aggregatePeerEvidence([
      { slug: "react", rating: 5, raterKey: "a" },
      { slug: "go", rating: 3, raterKey: "b" },
    ]);
    expect(peerSkillsFromPayload(out)).toEqual([
      { slug: "go", level: 3, rating: 3, raters: 1 },
      { slug: "react", level: 4, rating: 5, raters: 1 },
    ]);
  });
  it("still reads evidence stored before ratings were 1-5", () => {
    expect(peerSkillsFromPayload({ version: 1, verified: true, skills: [{ slug: "go", level: 3, raters: 2 }] })).toEqual([
      expect.objectContaining({ slug: "go", level: 3 }),
    ]);
  });
});
