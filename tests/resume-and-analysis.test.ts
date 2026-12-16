import { describe, expect, it } from "vitest";

import { notificationPayloadSchema } from "@/lib/notifications-core";
import { inferRoles, keywordSkills } from "@/lib/project-analysis-core";
import { matchSkillsWithEvidence } from "@/lib/resume-matcher";
import { looksLikePdf } from "@/lib/resume-upload";

const catalog = [
  { slug: "react", name: "React", aliases: ["ReactJS"], strictMatch: true, category: "FRAMEWORK" as const },
  { slug: "postgresql", name: "PostgreSQL", aliases: ["Postgres"], strictMatch: false, category: "DATABASE" as const },
  { slug: "docker", name: "Docker", aliases: [], strictMatch: false, category: "TOOL" as const },
  { slug: "figma", name: "Figma", aliases: [], strictMatch: false, category: "DESIGN" as const },
];

describe("looksLikePdf", () => {
  it("decides on content, not the claimed type", () => {
    expect(looksLikePdf(Buffer.from("%PDF-1.7\n..."))).toBe(true);
    expect(looksLikePdf(Buffer.from("\n\n%PDF-1.4"))).toBe(true);
    expect(looksLikePdf(Buffer.from("<html><script>alert(1)</script>"))).toBe(false);
    expect(looksLikePdf(Buffer.from("MZ\x90\x00 executable"))).toBe(false);
    expect(looksLikePdf(new Uint8Array())).toBe(false);
  });
});

describe("matchSkillsWithEvidence", () => {
  const text = ["Jane Doe", "Skills: React, Docker", "Projects", "Built a ledger on Postgres and React with Docker compose"].join("\n");

  it("records the line each skill came from, preferring usage over a list entry", () => {
    const ev = matchSkillsWithEvidence(text, catalog);
    const pg = ev.find((e) => e.slug === "postgresql")!;
    expect(pg.snippet).toMatch(/ledger on Postgres/);
    expect(pg.inSkillsSection).toBe(false);
    const react = ev.find((e) => e.slug === "react")!;
    expect(react.confidence).toBe(0.9); // listed and used
    expect(ev.find((e) => e.slug === "figma")).toBeUndefined();
  });

  it("marks list-only skills with lower confidence", () => {
    const ev = matchSkillsWithEvidence("Skills: Docker\nEducation\nB.Tech", catalog);
    expect(ev).toEqual([{ slug: "docker", snippet: "Skills: Docker", inSkillsSection: true, confidence: 0.6 }]);
  });
});

describe("project analysis fallback", () => {
  it("only returns skills the description actually names", () => {
    const s = keywordSkills("A React dashboard backed by PostgreSQL, deployed with Docker", catalog);
    expect(s.map((x) => x.slug)).toEqual(["react", "postgresql", "docker"]);
    expect(s.every((x) => x.source === "keyword")).toBe(true);
    expect(keywordSkills("a fun app for students", catalog)).toEqual([]);
  });

  it("groups skills into roles by explicit mapping, then category", () => {
    expect(
      inferRoles([
        { slug: "react", name: "React", category: "FRAMEWORK" },
        { slug: "postgresql", name: "PostgreSQL", category: "DATABASE" },
        { slug: "figma", name: "Figma", category: "DESIGN" },
        { slug: "git", name: "Git", category: "TOOL" },
      ]),
    ).toEqual([
      { role: "Frontend", skills: ["React"] },
      { role: "Database", skills: ["PostgreSQL"] },
      { role: "Design", skills: ["Figma"] },
    ]);
  });
});

describe("notification payloads", () => {
  const base = { userId: "u1", type: "TEAM_INVITE" as const, title: "t", body: "b" };
  it("accept in-app links only (no open redirects)", () => {
    expect(notificationPayloadSchema.safeParse({ ...base, link: "/invites" }).success).toBe(true);
    expect(notificationPayloadSchema.safeParse({ ...base, link: "https://evil.test" }).success).toBe(false);
    expect(notificationPayloadSchema.safeParse({ ...base, link: "//evil.test" }).success).toBe(false);
    expect(notificationPayloadSchema.safeParse({ ...base, link: "javascript:alert(1)" }).success).toBe(false);
  });
});
