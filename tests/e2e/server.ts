// Started by playwright.config.ts: prepares the e2e database, then builds and
// serves the production app against it. Set E2E_SKIP_BUILD=1 to reuse a build.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

import { PrismaClient } from "@prisma/client";

import { BASE_URL, CRON_SECRET, DIST, GITHUB_PORT, PORT, e2eDatabaseUrl } from "./env";
import { GITHUB_STUB_ENV, startGithubStub } from "./github-stub";

async function main() {
  const DATABASE_URL = e2eDatabaseUrl();
  const name = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
  const admin = new URL(DATABASE_URL);
  admin.pathname = "/postgres";
  const server = new PrismaClient({ datasourceUrl: admin.toString() });
  const found = await server.$queryRaw<unknown[]>`SELECT 1 FROM pg_database WHERE datname = ${name}`;
  if (found.length === 0) await server.$executeRawUnsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
  await server.$disconnect();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Nothing real is contacted, whatever .env holds.
    ...Object.fromEntries(
      ["BLOB_READ_WRITE_TOKEN", "REDIS_URL", "RESEND_API_KEY", "OPENROUTER_API_KEY", "OCR_SPACE_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ADMIN_EMAILS", "ALLOWED_EMAIL_DOMAINS", "ALLOWED_EMAIL_DOMAIN", "DEMO_LOGIN"].map((k) => [k, ""]),
    ),
    ...GITHUB_STUB_ENV(GITHUB_PORT),
    DATABASE_URL,
    AUTH_URL: BASE_URL,
    AUTH_SECRET: "e2e-only-not-a-secret-e2e-only-not-a-secret",
    CRON_SECRET,
    NEXT_DIST_DIR: DIST,
    RESUME_STORAGE_DIR: ".data/e2e-resumes",
    LOG_LEVEL: "warn",
  };
  const run = (args: string[]) => {
    const r = spawnSync(process.execPath, args, { stdio: "inherit", env });
    if (r.status !== 0) throw new Error(`${args.join(" ")} failed`);
  };

  run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  const db = new PrismaClient({ datasourceUrl: DATABASE_URL });
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await db.$disconnect();
  run(["--import", "tsx", "prisma/seed-catalog.ts"]);

  if (!process.env.E2E_SKIP_BUILD || !existsSync(`${DIST}/BUILD_ID`)) run(["node_modules/next/dist/bin/next", "build"]);
  startGithubStub(GITHUB_PORT);
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { stdio: "inherit", env });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => app.kill(signal));
  app.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
