import { describe, expect, it } from "vitest";

import { diffLedger, type WantedRow } from "@/lib/evidence-ledger";

const row = (over: Partial<WantedRow> = {}): WantedRow => ({
  skillId: "react",
  source: "GITHUB",
  sourceRef: "github:1:web",
  detail: { repo: "web", bytes: 10 },
  weight: 20,
  confidence: 0.8,
  extractorVersion: "github/3",
  ...over,
} as WantedRow);
const stored = (id: string, over: Partial<WantedRow> = {}) => ({ id, ...row(over) });

describe("diffLedger", () => {
  it("writes nothing when nothing changed, whatever order the JSON keys are in", () => {
    expect(diffLedger([stored("a", { detail: { bytes: 10, repo: "web" } })], [row()])).toEqual({ supersede: [], add: [] });
  });
  it("supersedes and re-adds a row whose content changed", () => {
    expect(diffLedger([stored("a", { weight: 10 })], [row()])).toEqual({ supersede: ["a"], add: [row()] });
    expect(diffLedger([stored("a", { extractorVersion: "github/2" })], [row()]).supersede).toEqual(["a"]);
  });
  it("supersedes evidence that is gone and adds what is new", () => {
    const next = row({ sourceRef: "github:1:api" });
    expect(diffLedger([stored("a")], [next])).toEqual({ supersede: ["a"], add: [next] });
    expect(diffLedger([stored("a")], [])).toEqual({ supersede: ["a"], add: [] });
  });
});
