// `npm run demo`: everything needed to show SkillGrid, without any external
// account. Uses its own database (skillgrid_demo) on the local server that
// DATABASE_URL points at, so it never touches your development data.
//   npm run demo               start, seeding on the first run
//   npm run demo -- --reset    reseed first
//   PORT=4000 npm run demo     another port (default 3001)

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";

import { PrismaClient } from "@prisma/client";

import { assertLocalDatabase } from "./local-db";

const DATABASE = "skillgrid_demo";
const PORT = process.env.PORT || "3001";
const DIST = ".next-demo";

// Nothing leaves this machine, and nothing is shared with your development setup.
const SWITCHED_OFF = [
  "BLOB_READ_WRITE_TOKEN",
  "REDIS_URL",
  "RESEND_API_KEY",
  "OPENROUTER_API_KEY",
  "OCR_SPACE_API_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "ADMIN_EMAILS",
  "ALLOWED_EMAIL_DOMAINS",
  "ALLOWED_EMAIL_DOMAIN",
  "CRON_SECRET",
];

async function main() {
  if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  assertLocalDatabase();
  const url = new URL(process.env.DATABASE_URL!);

  const server = new PrismaClient({ datasourceUrl: url.toString() });
  const found = await server.$queryRaw<unknown[]>`SELECT 1 FROM pg_database WHERE datname = ${DATABASE}`;
  if (found.length === 0) await server.$executeRawUnsafe(`CREATE DATABASE "${DATABASE}"`);
  await server.$disconnect();
  url.pathname = `/${DATABASE}`;

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...Object.fromEntries(SWITCHED_OFF.map((k) => [k, ""])),
    DATABASE_URL: url.toString(),
    DEMO_LOGIN: "true",
    AUTH_URL: `http://localhost:${PORT}`,
    AUTH_SECRET: randomBytes(32).toString("base64"),
    NEXT_DIST_DIR: DIST,
    RESUME_STORAGE_DIR: ".data/demo-resumes",
    LOG_LEVEL: "warn",
  };
  const run = (label: string, args: string[]) => {
    console.log(`${label}...`);
    const r = spawnSync(process.execPath, args, { stdio: "inherit", env });
    if (r.status !== 0) throw new Error(`${label} failed.`);
  };

  run("Applying migrations", ["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  const demo = new PrismaClient({ datasourceUrl: url.toString() });
  const seeded = (await demo.user.count({ where: { isDemo: true } })) > 0;
  await demo.$disconnect();
  if (!seeded || process.argv.includes("--reset")) run("Seeding demo data", ["--import", "tsx", "prisma/seed.ts"]);

  // A font download that fails once stays in Turbopack's cache as a broken page.
  // A few seconds of compiling is cheaper than finding that out mid-demo.
  rmSync(DIST, { recursive: true, force: true });
  console.log(`\nOpen http://localhost:${PORT}/demo and pick an account.\n`);
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", PORT], { stdio: "inherit", env });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => app.kill(signal));
  app.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
