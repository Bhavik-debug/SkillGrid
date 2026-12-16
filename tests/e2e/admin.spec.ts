import { expect, test } from "@playwright/test";

import { BASE_URL } from "./env";
import { db, signedInPage, told } from "./helpers";

test.afterAll(() => db.$disconnect());
const logged = (action: string, actorId: string) => expect.poll(() => db.auditLog.count({ where: { action, actorId } }), { message: action }).toBeGreaterThan(0);

test("skill requests: approve with an alias, merge, reject with a reason", async ({ browser }) => {
  const admin = await signedInPage(browser, "Skye Admin", { admin: true, onboarded: true });
  const asker = await signedInPage(browser, "Rory Reporter", { onboarded: true });
  const other = await signedInPage(browser, "Remy Reporter", { onboarded: true });
  for (const [who, rawName] of [[asker, "Quuxlang"], [other, "Quuxlang"], [asker, "Reactt Framework"], [asker, "Acme Corp"]] as const) {
    const res = await who.page.request.post("/api/v1/me/skill-requests", { headers: { origin: BASE_URL }, data: { name: rawName, level: "INTERMEDIATE" } });
    expect(res.ok(), `${rawName}: ${await res.text()}`).toBe(true);
  }

  const { page } = admin;
  const card = (name: string) => page.getByRole("article").filter({ has: page.getByRole("heading", { name }) });
  await page.goto("/admin/skill-requests");
  await expect(card("Quuxlang")).toContainText("2 reporters");
  await card("Quuxlang").getByLabel("Aliases (comma-separated)").fill("Quux Script");
  await card("Quuxlang").getByLabel("Category").selectOption("LANGUAGE");
  await card("Quuxlang").getByRole("button", { name: "Approve" }).click();
  await expect(card("Quuxlang")).toHaveCount(0);
  expect(await db.skill.findUniqueOrThrow({ where: { slug: "quuxlang" } })).toMatchObject({ category: "LANGUAGE", aliases: ["Quux Script"] });
  expect(await db.userSkill.count({ where: { skill: { slug: "quuxlang" } } })).toBe(2);

  // A wrong target says why and keeps the request.
  await card("Reactt Framework").getByLabel("Target skill slug").fill("no-such-skill");
  await card("Reactt Framework").getByRole("button", { name: "Merge", exact: true }).click();
  await expect(card("Reactt Framework").getByRole("status")).toBeVisible();
  await card("Reactt Framework").getByLabel("Target skill slug").fill("react");
  await card("Reactt Framework").getByRole("button", { name: "Merge", exact: true }).click();
  await expect(card("Reactt Framework")).toHaveCount(0);
  expect(await db.userSkill.count({ where: { userId: asker.id, skill: { slug: "react" } } })).toBe(1);
  expect((await db.skill.findUniqueOrThrow({ where: { slug: "react" } })).aliases).toContain("Reactt Framework");

  await card("Acme Corp").getByLabel(/Reason for rejecting/).fill("It's a company, not a skill");
  await card("Acme Corp").getByRole("button", { name: /^Reject/ }).click();
  await expect(card("Acme Corp")).toHaveCount(0);
  await told(asker.page, "It's a company, not a skill");
  expect(await db.auditLog.count({ where: { actorId: admin.id } })).toBeGreaterThanOrEqual(3);
  expect([...admin.problems, ...asker.problems, ...other.problems]).toEqual([]);
});

test("hackathons: validation, create, edit, hide and restore", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Hari Admin", { admin: true, onboarded: true });
  const member = await signedInPage(browser, "Hema Member", { onboarded: true });
  await page.goto("/admin/hackathons");
  await page.getByText("Add a hackathon by hand").click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create hackathon" }) });
  const create = async (starts: string, ends: string) => {
    await form.getByLabel("Name", { exact: true }).fill("Console Cup");
    await form.getByLabel("Starts (IST)").fill(starts);
    await form.getByLabel("Ends (IST)").fill(ends);
    await form.getByRole("button", { name: "Create hackathon" }).click();
  };
  await create("2031-03-02T10:00", "2031-03-01T10:00");
  await expect(form.getByRole("alert")).toBeVisible();
  expect(await db.hackathon.count({ where: { name: "Console Cup" } })).toBe(0);
  await create("2031-03-01T10:00", "2031-03-02T10:00");
  await expect(page.getByRole("link", { name: "Console Cup" })).toBeVisible();
  // Entered in IST, stored as the same moment in UTC.
  expect((await db.hackathon.findUniqueOrThrow({ where: { slug: "console-cup" } })).startsAt.toISOString()).toBe("2031-03-01T04:30:00.000Z");
  await logged("hackathon.created", id);

  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Console Cup" }) });
  await row.getByText("Edit details").click();
  await row.getByLabel("Location (optional)").fill("Patiala");
  await row.getByRole("button", { name: "Save changes" }).click();
  await expect(row.getByRole("status")).toContainText("Changes saved");
  await expect(row.getByText(/· Patiala/)).toBeVisible();
  await logged("hackathon.updated", id);

  await row.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(row.getByRole("button", { name: "Restore" })).toBeVisible();
  // Gone from the list. The page stays reachable by link, for teams already in it.
  const listed = member.page.getByRole("link", { name: /Console Cup/ });
  await member.page.goto("/hackathons");
  await expect(listed).toHaveCount(0);
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByRole("button", { name: "Hide", exact: true })).toBeVisible();
  await member.page.goto("/hackathons");
  await expect(listed.first()).toBeVisible();
  await logged("hackathon.visibility_changed", id);
  expect(problems).toEqual([]);
});

test("users: make and unmake an admin, suspend with a reason and reinstate", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Uma Admin", { admin: true, onboarded: true });
  const target = await signedInPage(browser, "Tariq Target", { onboarded: true });
  await page.goto("/admin/users");
  await page.getByLabel("Name or email").fill("Tariq");
  await page.getByRole("button", { name: "Search" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Tariq Target" });
  const api = async () => (await target.page.request.get("/api/v1/admin/users")).status();
  expect(await api()).toBe(403);
  await row.getByRole("button", { name: "Make admin" }).click();
  await expect(row.getByRole("button", { name: "Remove admin role" })).toBeVisible();
  expect(await api()).toBe(200);
  await row.getByRole("button", { name: "Remove admin role" }).click();
  await expect(row.getByRole("button", { name: "Make admin" })).toBeVisible();
  expect(await api()).toBe(403);

  await row.getByLabel("Reason for suspending Tariq Target").fill("Spam invites");
  await row.getByRole("button", { name: "Suspend" }).click();
  await expect(row.getByText("Reason: Spam invites")).toBeVisible();
  await target.page.goto("/dashboard");
  expect(new URL(target.page.url()).pathname).toBe("/");
  await row.getByRole("button", { name: "Reinstate" }).click();
  await expect(row.getByRole("button", { name: "Suspend" })).toBeVisible();
  for (const action of ["user.role_changed", "user.suspended", "user.reinstated"]) await logged(action, id);
  expect(problems).toEqual([]);
});

test("operations: a dead job is retried and the audit log shows it", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Omi Admin", { admin: true, onboarded: true });
  const job = await db.job.create({ data: { type: "scores.policy", status: "DEAD", attempts: 5, lastError: "e2e: gave up" } });
  const dead = page.getByRole("listitem").filter({ hasText: "e2e: gave up" });
  await page.goto("/admin/operations");
  await dead.getByRole("button", { name: "Retry" }).click();
  await expect(dead).toHaveCount(0);
  expect((await db.job.findUniqueOrThrow({ where: { id: job.id } })).status).not.toBe("DEAD");
  await logged("job.retried", id);
  await page.reload();
  await expect(page.getByRole("region", { name: "Audit log table" }).getByRole("row", { name: /Omi Admin.*job\.retried/ })).toBeVisible();
  expect(problems).toEqual([]);
});
