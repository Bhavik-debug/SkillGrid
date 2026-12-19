import { describe, expect, it } from "vitest";

import { MAX_PROJECT_LINKS, projectLinkError, projectLinks, safeHref } from "@/lib/schemas/url";

describe("project links", () => {
  it("accepts http(s) links and stores the parser's own spelling", () => {
    expect(projectLinks.parse(["  HTTPS://GitHub.com/me/App ", "http://example.org"])).toEqual(["https://github.com/me/App", "http://example.org/"]);
  });

  it("rejects everything a browser could run or misread", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "java\nscript:alert(1)",
      " \tjavascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.org/x",
      "//evil.test",
      "/relative",
      "github.com/me",
      "https://user:pass@example.org",
      "https://localhost",
      "https://",
      "x",
    ]) {
      expect(projectLinks.safeParse([bad]).success, bad).toBe(false);
      expect(safeHref(bad), bad).toBeNull();
      expect(projectLinkError(bad), bad).toBeTruthy();
    }
  });

  it("drops blanks, merges duplicates and enforces the limit", () => {
    expect(projectLinks.parse(["", "  ", "https://a.dev", "https://A.dev/"])).toEqual(["https://a.dev/"]);
    const many = Array.from({ length: MAX_PROJECT_LINKS + 1 }, (_, i) => `https://a.dev/${i}`);
    expect(projectLinks.safeParse(many).success).toBe(false);
    expect(projectLinks.safeParse([`https://a.dev/${"x".repeat(400)}`]).success).toBe(false);
  });

  it("is quiet about an empty field", () => {
    expect(projectLinkError("  ")).toBeNull();
  });
});
