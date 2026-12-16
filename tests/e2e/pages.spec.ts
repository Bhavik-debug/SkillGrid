import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { db, makeHackathon, signedInPage, watch } from "./helpers";

test.afterAll(() => db.$disconnect());

const MEMBER_PAGES = [
  "/dashboard", "/dashboard/teammates", "/dashboard/teams", "/hackathons", "/hackathons/accessible-hack", "/teams",
  "/invites", "/notifications", "/profile", "/profile/edit", "/profile/grid", "/profile/skills", "/profile/resume", "/profile/feedback",
];
const ADMIN_PAGES = ["/admin/skill-requests", "/admin/hackathons", "/admin/users", "/admin/feedback", "/admin/operations"];

test("signed-out visitors see the landing page and nothing else", async ({ page }) => {
  const problems = watch(page);
  const res = await page.goto("/");
  const csp = res!.headers()["content-security-policy"];
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'(;|$)/);
  expect(csp).not.toContain("unsafe-eval");
  expect(res!.headers()).toMatchObject({ "x-frame-options": "DENY", "x-content-type-options": "nosniff" });
  // This server has no Google credentials. Say so instead of sending people to a Google error.
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "isn't configured on this server" })).toBeVisible();
  for (const path of MEMBER_PAGES) {
    await page.goto(path);
    expect(new URL(page.url()).pathname, path).toBe("/");
  }
  for (const path of ADMIN_PAGES) expect((await page.goto(path))!.status(), path).toBe(404);
  // The demo sign-in doesn't exist in a production build.
  expect((await page.goto("/demo"))!.status()).toBe(404);
  expect(problems).toEqual([]);
});

test("members can't open admin pages", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Mira Member", { onboarded: true });
  for (const path of ADMIN_PAGES) {
    await page.goto(path);
    await expect(page.getByText("SkillGrid admin"), path).toHaveCount(0);
  }
});

test("asking for a page without its layout doesn't skip the permission check", async ({ browser, request }) => {
  // What the browser sends on a client navigation, claiming the layouts are already on screen.
  const segment = (path: string) => {
    const tree = path.split("/").filter(Boolean).reduceRight<unknown>((child, part) => [part, { children: child }], ["__PAGE__", {}, null, "refetch"]);
    return { RSC: "1", "Next-Router-State-Tree": encodeURIComponent(JSON.stringify(["", { children: tree }, null, null])) };
  };
  await db.auditLog.create({ data: { action: "e2e.secret", entityType: "e2e", entityId: "e2e" } });
  const admin = await signedInPage(browser, "Rae Admin", { admin: true, onboarded: true });
  const member = await signedInPage(browser, "Ron Member", { onboarded: true });
  const path = "/admin/operations";
  // The request really does reach the page on its own: an admin gets its data.
  expect(await (await admin.page.request.get(path, { headers: segment(path) })).text()).toContain("e2e.secret");
  expect(await (await member.page.request.get(path, { headers: segment(path) })).text()).not.toContain("e2e.secret");
  expect(await (await request.get(path, { headers: segment(path) })).text()).not.toContain("e2e.secret");
});

test("a suspended member is signed out of everything", async ({ browser }) => {
  const { page, id } = await signedInPage(browser, "Sam Suspended", { onboarded: true });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Welcome, Sam" })).toBeVisible();
  await db.user.update({ where: { id }, data: { suspendedAt: new Date() } });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Welcome, Sam" })).toHaveCount(0);
  expect((await page.request.get("/api/v1/me")).status()).toBeGreaterThanOrEqual(401);
});

for (const [label, viewport] of [["phone", { width: 375, height: 800 }], ["laptop", { width: 1280, height: 900 }]] as const) {
  test(`every page fits a ${label}, has one main heading and passes axe`, async ({ browser }) => {
    test.setTimeout(240_000);
    if (!(await db.hackathon.findUnique({ where: { slug: "accessible-hack" } }))) await makeHackathon("Accessible Hack");
    const { page, problems } = await signedInPage(browser, `Axe ${label}`, { admin: true, onboarded: true, viewport });
    const found: string[] = [];
    for (const path of ["/", ...MEMBER_PAGES, ...ADMIN_PAGES]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) found.push(`${path}: ${overflow}px wider than the screen`);
      const headings = await page.getByRole("heading", { level: 1 }).count();
      if (headings !== 1) found.push(`${path}: ${headings} h1 headings`);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      for (const v of violations) found.push(`${path}: ${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
    }
    expect(found).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test("the keyboard can reach and use the skill picker", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Kay Board", { onboarded: true });
  await page.goto("/profile/skills");
  const search = page.getByRole("combobox", { name: "Search skills" });
  await search.focus();
  await page.keyboard.type("Rust");
  await expect(page.getByRole("option", { name: /Rust/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Your skills" }).getByRole("radiogroup", { name: "Rust" })).toBeVisible();
});
