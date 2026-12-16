import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skillgrid-worker-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function startWorker() {
  // The worker runs in an empty folder, so tell tsx where the "@/" paths are defined.
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: resolve("tsconfig.json"), NODE_ENV: "development", LOG_LEVEL: "info" };
  delete env.VITEST;
  delete env.DATABASE_URL;
  const r = spawnSync(process.execPath, ["--import", tsx, resolve("scripts/worker.ts")], { cwd: dir, env, encoding: "utf8", timeout: 20_000 });
  return { code: r.status, output: r.stdout + r.stderr };
}

describe("npm run worker", () => {
  it("stops with a reason when there is no database URL", () => {
    const r = startWorker();
    expect(r.code).toBe(1);
    expect(r.output).toContain("DATABASE_URL is not set");
  }, 30_000);

  it("reads .env from the project folder", () => {
    // A URL it must refuse: the message proves the file was read, without starting any jobs.
    writeFileSync(join(dir, ".env"), 'DATABASE_URL="mysql://localhost/x"\n');
    const r = startWorker();
    expect(r.code).toBe(1);
    expect(r.output).toContain("must be a postgresql:// URL");
  }, 30_000);
});
