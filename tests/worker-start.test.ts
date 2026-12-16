import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Never run the worker here without an explicit, unusable DATABASE_URL: Prisma's
// client falls back to the project's own .env, so it would work on a real database.

const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skillgrid-worker-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], extra: Record<string, string>) {
  // The folder is empty, so tell tsx where the "@/" paths are defined.
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: resolve("tsconfig.json"), NODE_ENV: "development", LOG_LEVEL: "info", ...extra };
  delete env.VITEST;
  const r = spawnSync(process.execPath, ["--import", tsx, ...args], { cwd: dir, env, encoding: "utf8", timeout: 20_000 });
  return { code: r.status, output: r.stdout + r.stderr };
}

describe("npm run worker", () => {
  it("stops with a reason when the database URL is unusable", () => {
    const r = run([resolve("scripts/worker.ts")], { DATABASE_URL: "mysql://localhost/x" });
    expect(r.code).toBe(1);
    expect(r.output).toContain("must be a postgresql:// URL");
  }, 30_000);

  it("reads .env from the project folder before anything else, without overriding what is set", () => {
    writeFileSync(join(dir, ".env"), "FROM_FILE=file\nFROM_SHELL=file\n");
    writeFileSync(join(dir, "show.ts"), `import ${JSON.stringify(pathToFileURL(resolve("scripts/load-env.ts")).href)};\nconsole.log(process.env.FROM_FILE, process.env.FROM_SHELL);\n`);
    expect(run([join(dir, "show.ts")], { FROM_SHELL: "shell" }).output.trim()).toBe("file shell");
  }, 30_000);
});
