// `npm run db:seed`: the skill catalog plus a demo campus, for a local database.
//
// Everything it creates is synthetic and marked so (users.isDemo,
// hackathons.isDemo, "(demo)" in hackathon names, demo: true on GitHub
// evidence). Running it again replaces the demo rows and nothing else.
//   --remove            only delete the demo rows
//   --with-real-users   allow it in a database that has real accounts

import { spawnSync } from "node:child_process";

import { assertLocalDatabase, loadEnv } from "../scripts/local-db";

async function main() {
  loadEnv();
  const database = assertLocalDatabase();
  // The demo must not reach outside this machine, whatever .env has configured.
  for (const key of ["BLOB_READ_WRITE_TOKEN", "RESEND_API_KEY", "OPENROUTER_API_KEY", "OCR_SPACE_API_KEY", "REDIS_URL"]) process.env[key] = "";
  process.env.LOG_LEVEL ||= "warn";

  const { prisma } = await import("../lib/prisma");
  const { removeDemo, seedDemo } = await import("./seed-data/demo");
  try {
    if (process.argv.includes("--remove")) {
      console.log(`Removed ${await removeDemo()} demo accounts from "${database}".`);
      return;
    }
    const real = await prisma.user.count({ where: { isDemo: false } });
    if (real > 0 && !process.argv.includes("--with-real-users")) {
      throw new Error(
        `"${database}" has ${real} real account${real === 1 ? "" : "s"}, so demo data was not added.\n` +
          "Use `npm run demo`, which keeps it in its own database, or pass --with-real-users if mixing them is what you want.",
      );
    }
    const catalog = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed-catalog.ts"], { stdio: "inherit" });
    if (catalog.status !== 0) throw new Error("Seeding the skill catalog failed.");
    console.log(`Demo data in "${database}": ${await seedDemo()}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
