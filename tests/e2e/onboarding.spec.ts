import { expect, test, type Page } from "@playwright/test";

import { makePdf } from "../../prisma/seed-data/pdf";
import { db, pickSkill, signedInPage, step } from "./helpers";

// Each step is also opened by a full page load, where the server's HTML and
// the browser's first render have to agree. `problems` fails on any mismatch.
test.afterAll(() => db.$disconnect());

async function reload(page: Page, title: string) {
  await step(page, title);
  await page.reload();
  await step(page, title);
}

/** From "Add your skills" to "Link your GitHub", reloading on every step. */
async function middleSteps(page: Page, userId: string, atLeast: number) {
  await expect.poll(() => db.userSkill.count({ where: { userId } })).toBeGreaterThanOrEqual(atLeast);
  await reload(page, "Add your skills");
  await page.getByRole("button", { name: "Continue" }).click();
  await reload(page, "What are you interested in?");
  await page.getByRole("button", { name: "Web Dev" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await reload(page, "When are you usually free?");
  await page.getByRole("button", { name: /^Weekdays & Weekends/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await reload(page, "Show off a project or two");
  await page.getByRole("button", { name: "Skip" }).click();
  await reload(page, "Link your GitHub");
}

async function finish(page: Page, firstName: string) {
  await page.getByRole("button", { name: "Skip" }).click();
  await reload(page, "Review and submit");
  await page.getByRole("button", { name: "Submit profile" }).click();
  await expect(page.getByRole("heading", { name: `Welcome, ${firstName}` })).toBeVisible();
}

test("coming back from GitHub with an error, and every step by hand", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Hana Hydrate");
  await page.goto("/onboarding?github=error&reason=not_configured");
  await page.getByRole("button", { name: /I'll fill it in by hand/ }).click();
  await step(page, "Add your skills");
  await pickSkill(page, "Search skills", "React");
  await middleSteps(page, id, 1);

  // The real return: the draft is on the GitHub step, and the page says what went wrong.
  for (const [reason, text] of [["not_configured", "isn't configured on this server"], ["denied", "didn't approve access"], ["nonsense", ""]]) {
    await page.goto(`/onboarding?github=error&reason=${reason}`);
    await step(page, "Link your GitHub");
    if (text) await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible();
  }
  await finish(page, "Hana");
  expect(problems).toEqual([]);
});

test("every step with a resume", async ({ browser }) => {
  const { page, id, problems } = await signedInPage(browser, "Ravi Resume");
  await page.goto("/onboarding?github=error&reason=not_configured");
  await page.getByRole("button", { name: /I have a resume/ }).click();
  await reload(page, "Upload your resume");
  // No OCR key on this server, so it says so up front (F-04).
  await expect(page.getByText("Scanned PDFs can't be read yet.")).toBeVisible();
  const upload = async (name: string, pdf: Buffer) => {
    await page.locator('input[name="resume"]').setInputFiles({ name, mimeType: "application/pdf", buffer: pdf });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
  };
  await upload("scan.pdf", makePdf([[]]));
  await expect(page.getByRole("alert").filter({ hasText: "this server can't read scans yet" })).toBeVisible({ timeout: 30_000 });
  await upload("ravi.pdf", makePdf([["Ravi Resume", "ravi@example.edu  github.com/ravi", "Education", "B.E. Computer Engineering, 2024 - 2028", "Skills", "Docker, FastAPI", "Experience", "Built a timetable service.", "Projects", "Campus map"]]));
  await expect(page.getByText(/\d+ skills found\./)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("via FastAPI")).toBeVisible(); // Python (F-01)
  await expect(page.getByText("Git", { exact: true })).toHaveCount(0); // only a GitHub link (F-02)
  await reload(page, "Upload your resume");
  await page.getByRole("button", { name: "Continue" }).click();
  await step(page, "Add your skills");
  await page.getByRole("button", { name: /^Add all/ }).click();
  await middleSteps(page, id, 2);
  await finish(page, "Ravi");

  // The public profile says where an implied skill comes from.
  const other = await signedInPage(browser, "Olga Other", { onboarded: true });
  await other.page.goto(`/developers/${id}`);
  await expect(other.page.getByText(/implied by FastAPI on their resume/i).first()).toBeVisible();
  expect([...problems, ...other.problems]).toEqual([]);
});
