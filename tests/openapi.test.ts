import { readFileSync, readdirSync, statSync } from "node:fs";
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

const routes = routeFiles(ROOT)
  .map((file) => ({
    path: ("/" + relative(ROOT, file).split(sep).slice(0, -1).join("/")).replace(/\[([^\]]+)\]/g, "{$1}"),
    methods: [...readFileSync(file, "utf8").matchAll(/export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1].toLowerCase()).sort(),
  }))
  .filter((r) => r.path !== "/openapi.json");

describe("OpenAPI document", () => {
  it("documents exactly the routes and methods that exist", () => {
    const documented = Object.entries(openApiDocument.paths).map(([path, ops]) => ({ path, methods: Object.keys(ops).sort() }));
    const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
    expect(documented.sort(byPath)).toEqual([...routes].sort(byPath));
  });

  it("describes query parameters and bodies from the schemas the handlers use", () => {
    const developers = openApiDocument.paths["/developers"].get as { parameters: { name: string; schema: { enum?: string[] } }[] };
    expect(developers.parameters.map((p) => p.name)).toEqual(expect.arrayContaining(["skill", "sort", "cursor"]));
    expect(developers.parameters.find((p) => p.name === "sort")!.schema.enum).toEqual(["score", "verified", "active"]);
    const feedback = JSON.stringify(openApiDocument.paths["/feedback"].post);
    expect(feedback).toContain('"maximum":5');
  });

  it("matches the committed docs/openapi.json (run `npm run openapi` after changing the API)", () => {
    const committed = JSON.parse(readFileSync(join(__dirname, "..", "docs", "openapi.json"), "utf8"));
    expect(committed).toEqual(JSON.parse(JSON.stringify(openApiDocument)));
  });
});
