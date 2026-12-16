import { spawnSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { db, openAs } from "./helpers";

// Runs last (files run in name order): fills the e2e database with
// `npm run db:seed`, then opens every page as a seeded member and admin.
test.describe.configure({ mode: "serial" });
test.afterAll(() => db.$disconnect());

test.beforeAll(() => {
  test.setTimeout(180_000);
  const seed = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.ts", "--with-real-users"], {
    env: { ...process.env, NODE_ENV: "development", AUTH_SECRET: "e2e-only-not-a-secret", RESUME_STORAGE_DIR: ".data/e2e-resumes" },
    encoding: "utf8",
  });
  expect(seed.status, seed.stderr).toBe(0);
});

async function open(page: Page, paths: string[]) {
  for (const path of paths) {
    expect((await page.goto(path))!.status(), path).toBe(200);
    await page.waitForLoadState("networkidle");
    expect(page.url(), "stayed on the page").toContain(path);
    await expect(page.getByRole("heading", { level: 1 }), path).toHaveCount(1);
    await expect(page.getByText("Something went wrong"), path).toHaveCount(0);
  }
}

async function everyPage() {
  const [hackathons, people] = await Promise.all([
    db.hackathon.findMany({ where: { isDemo: true }, select: { slug: true } }),
    db.user.findMany({ where: { isDemo: true, role: "USER", profile: { onboardingCompletedAt: { not: null } } }, select: { id: true }, orderBy: { email: "asc" }, take: 4 }),
  ]);
  expect(hackathons.length).toBeGreaterThanOrEqual(3);
  return [
    "/", "/privacy", "/terms", "/dashboard", "/dashboard/teammates", "/dashboard/teammates?skill=react", "/dashboard/teams", "/hackathons", "/teams", "/invites", "/notifications",
    "/profile", "/profile/edit", "/profile/grid", "/profile/skills", "/profile/resume", "/profile/feedback",
    ...hackathons.map((h) => `/hackathons/${h.slug}`),
    ...people.map((p) => `/developers/${p.id}`),
  ];
}

test("every page as a seeded member", async ({ browser }) => {
  test.setTimeout(240_000);
  // Asha leads a team and has finished a hackathon, so recommendations and feedback have something to show.
  const lead = await db.user.findFirstOrThrow({ where: { isDemo: true, name: "Asha Verma" } });
  const past = await db.teamMember.findFirstOrThrow({ where: { userId: lead.id, hackathon: { endsAt: { lt: new Date() } } }, select: { hackathon: { select: { slug: true } } } });
  const { page, problems } = await openAs(browser, lead.id);
  await open(page, [...(await everyPage()), `/hackathons/${past.hackathon.slug}/feedback`]);

  const newcomer = await openAs(browser, (await db.user.findFirstOrThrow({ where: { isDemo: true, profile: { is: null } } })).id);
  await open(newcomer.page, ["/onboarding"]);
  expect([...problems, ...newcomer.problems]).toEqual([]);
});

test("every page as a seeded admin", async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = await db.user.findFirstOrThrow({ where: { isDemo: true, role: "ADMIN" } });
  const { page, problems } = await openAs(browser, admin.id);
  await open(page, [...(await everyPage()), "/admin/skill-requests", "/admin/hackathons", "/admin/users", "/admin/feedback", "/admin/operations"]);
  expect(problems).toEqual([]);
});

test("health and readiness", async ({ request }) => {
  expect((await request.get("/api/v1/health")).status()).toBe(200);
  expect((await request.get("/api/v1/ready")).status()).toBe(200);
});
