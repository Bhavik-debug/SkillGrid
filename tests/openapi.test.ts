import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { openApiDocument } from "@/lib/openapi";

const ROOT = join(__dirname, "..", "app", "api", "v1");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

describe("OpenAPI document", () => {
  it("documents every /api/v1 route", () => {
    const documented = new Set(Object.keys(openApiDocument.paths));
    const missing = routeFiles(ROOT)
      .map((f) => "/" + relative(ROOT, f).split(sep).slice(0, -1).join("/"))
      .map((p) => p.replace(/\[([^\]]+)\]/g, "{$1}"))
      .filter((p) => p !== "/openapi.json")
      .filter((p) => !documented.has(p));
    expect(missing).toEqual([]);
  });
});
