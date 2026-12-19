import { expect, test } from "@playwright/test";

import { db, signedInPage } from "./helpers";

test.afterAll(() => db.$disconnect());

test("time zone: starts at the browser's, is searchable, and saves the current name", async ({ browser }) => {
  // Chromium still calls this zone Asia/Calcutta.
  const { page, id, problems } = await signedInPage(browser, "Zara Zone", { onboarded: true, timezoneId: "Asia/Kolkata" });
  const saved = async () => (await db.profile.findUniqueOrThrow({ where: { userId: id } })).timeZone;
  const save = async (zone: string) => {
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(saved).toBe(zone);
  };
  await page.goto("/profile/edit");
  const box = page.getByRole("combobox", { name: "Time zone (optional)" });
  await expect(box).toHaveValue("Asia/Kolkata");
  await expect(page.getByText(/Taken from your browser/)).toBeVisible();
  expect(await saved()).toBeNull();
  await page.getByRole("checkbox", { name: "DevOps" }).check({ force: true });
  await save("Asia/Kolkata");

  // An old name finds the current one. Then by keyboard alone.
  await box.fill("calcutta");
  await expect(page.getByRole("option", { name: /Asia\/Kolkata/ })).toBeVisible();
  await box.fill("new york");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("America/New York");
  await save("America/New_York");
  await page.reload();
  await expect(box).toHaveValue("America/New York");
  expect(problems).toEqual([]);
});

test("a reminder shows its time in the reader's zone", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Nico Notified", { onboarded: true, timezoneId: "America/New_York" });
  await db.notification.create({
    data: { userId: id, type: "HACKATHON_REMINDER", title: "Starts soon", body: "Winter Hack starts on 2030-12-17T03:30:00.000Z.", data: { startsAt: "2030-12-17T03:30:00.000Z" } },
  });
  const line = page.getByText(/Winter Hack starts on/);
  await page.goto("/notifications");
  await expect(line).toContainText("16 Dec 2030, 10:30 pm"); // no zone in the profile: the browser's
  await db.profile.update({ where: { userId: id }, data: { timeZone: "Asia/Kolkata" } });
  await page.goto("/notifications");
  await expect(line).toContainText("17 Dec 2030, 9:00 am IST");
  await expect(line).not.toContainText(/T03:30|GMT/);
  expect(problems).toEqual([]);
});

test("the resume page says scans can't be read here", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Rex Scan", { onboarded: true });
  await page.goto("/profile/resume");
  await expect(page.getByText("scanned PDFs can't be read yet")).toBeVisible();
  await expect(page.getByText(/OCR/)).toHaveCount(0);
});
