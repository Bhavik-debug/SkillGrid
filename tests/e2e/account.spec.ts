import { expect, test } from "@playwright/test";

import { makePdf } from "../../prisma/seed-data/pdf";
import { db, pickSkill, signedInPage, step } from "./helpers";

test.afterAll(() => db.$disconnect());

test("edit a profile, be found by it, then delete the account", async ({ browser }) => {
  const dev = await signedInPage(browser, "Dev Kapoor", { onboarded: true });
  const other = await signedInPage(browser, "Omar Viewer", { onboarded: true });

  const { page } = dev;
  await page.goto("/profile/skills");
  const added = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/profile/skills"));
  await pickSkill(page, "Search skills", "Kubernetes");
  await (await added).finished();
  await expect(page.getByRole("region", { name: "Your skills" }).getByText("Kubernetes")).toBeVisible();

  await page.goto("/profile/edit");
  await page.getByRole("textbox", { name: "Bio" }).fill("Runs clusters for fun.");
  await page.getByRole("checkbox", { name: "DevOps" }).check({ force: true });
  const link = page.getByRole("textbox", { name: "Project link 1" });
  const save = page.getByRole("button", { name: "Save" });
  await link.fill("javascript:alert(1)");
  await expect(save).toBeDisabled(); // an unsafe link can't even be sent
  await link.fill("https://example.com/cluster");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: /saved/i })).toBeVisible();
  await page.reload();
  await expect(link).toHaveValue("https://example.com/cluster");

  // Another member finds them by skill and sees the profile, without the email address.
  await expect(async () => {
    await other.page.goto("/dashboard/teammates?skill=kubernetes");
    await expect(other.page.getByRole("link", { name: "Dev Kapoor" }).first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await other.page.goto(`/developers/${dev.id}`);
  await step(other.page, "Dev Kapoor");
  await expect(other.page.getByText("Runs clusters for fun.")).toBeVisible();
  const href = other.page.getByRole("link", { name: /example\.com\/cluster/ });
  await expect(href).toHaveAttribute("rel", /noopener.*noreferrer.*nofollow/);
  expect(await other.page.content()).not.toContain("@example.edu");

  await page.getByText("Delete your account").click();
  const confirm = page.getByRole("button", { name: "Delete my account for good" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("textbox", { name: /to confirm/ }).fill("delete my account");
  await confirm.click();
  await expect(page).toHaveURL(/\/\?deleted/);
  await page.goto("/dashboard");
  expect(new URL(page.url()).pathname).toBe("/");
  expect((await other.page.goto(`/developers/${dev.id}`))!.status()).toBe(404);
  expect(await db.user.count({ where: { id: dev.id } })).toBe(0);
  expect([...dev.problems, ...other.problems]).toEqual([]);
});

test("a resume of exactly 5 MB is read; one byte more is refused with a reason", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Rita Resume", { onboarded: true });
  const resume = makePdf([["Rita Resume", "rita@example.edu", "Education", "B.E. Computer Engineering, 2024 - 2028", "Skills", "Go, Redis", "Experience", "Wrote a cache in Go and Redis for the hostel booking site.", "Projects", "Cache"]]);
  const sized = (pdf: Buffer, bytes: number) => Buffer.concat([pdf, Buffer.alloc(bytes - pdf.length, "\n")]);
  const upload = (name: string, bytes: number, pdf = resume) => page.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/pdf", buffer: sized(pdf, bytes) });

  await page.goto("/profile/resume");
  await upload("too-big.pdf", 5 * 1024 * 1024 + 1);
  await expect(page.getByRole("alert").filter({ hasText: /5 ?MB/ })).toBeVisible();
  await upload("just-fits.pdf", 5 * 1024 * 1024);
  await expect(page.getByRole("alert").filter({ hasText: /5 ?MB/ })).toHaveCount(0); // the old error goes away
  await page.getByRole("button", { name: /upload/i }).click();
  const row = page.getByRole("region", { name: "Uploaded resumes" }).getByRole("listitem");
  await expect(row.getByText("Redis")).toBeVisible({ timeout: 40_000 });
  await expect(row.getByText("Current")).toBeVisible();

  // A PDF that isn't a resume is refused with the reason and a reference to quote.
  await upload("menu.pdf", 20_000, makePdf([["Canteen menu", "Monday: dosa, idli, vada, sambar, filter coffee and fresh lime soda. Tuesday: paratha with curd, pickle and a seasonal fruit."]]));
  await page.getByRole("button", { name: /upload/i }).click();
  const refused = row.filter({ hasText: "menu.pdf" });
  await expect(refused).toContainText("doesn't look like a resume", { timeout: 40_000 });
  await expect(refused).toContainText(/Reference \w{8}/);
});
