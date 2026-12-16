import { expect, test, type Page } from "@playwright/test";

import { db, makeHackathon, pickSkill, signedInPage, step } from "./helpers";

// One story told by three members and an admin, each in their own browser.
// The steps depend on each other, so they run in order and stop at a failure.
test.describe.configure({ mode: "serial" });

type Person = { page: Page; id: string; problems: string[] };
let alice: Person, bob: Person, cara: Person, admin: Person;
let hackathon: { id: string; slug: string; name: string };

test.beforeAll(async ({ browser }) => {
  hackathon = await makeHackathon("Monsoon Hack");
  alice = await signedInPage(browser, "Alice Rao");
  bob = await signedInPage(browser, "Bob Mehta");
  cara = await signedInPage(browser, "Cara Singh", { onboarded: true });
  admin = await signedInPage(browser, "Ada Admin", { admin: true, onboarded: true });
});
test.afterAll(() => db.$disconnect());

/** A skill's line in "How your scores are calculated". */
const scoreRow = (page: Page, skill: string) => page.getByRole("region", { name: "Score table" }).getByRole("row", { name: new RegExp(`^${skill} `) });

async function finishOnboarding(page: Page) {
  await step(page, "What are you interested in?");
  await page.getByRole("button", { name: "Web Dev" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await step(page, "When are you usually free?");
  await page.getByRole("button", { name: /^Weekdays & Weekends/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await step(page, "Show off a project or two");
  await page.getByRole("button", { name: "Skip" }).click();
  await step(page, "Link your GitHub");
}

test("onboarding by hand, with a skill the catalog doesn't have", async () => {
  const { page } = alice;
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("button", { name: /I'll fill it in by hand/ }).click();

  await step(page, "Add your skills");
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await pickSkill(page, "Search skills", "React");
  const mine = page.getByRole("region", { name: "Your skills" });
  await mine.getByRole("radiogroup", { name: "React" }).getByRole("radio").last().click();

  await page.getByRole("combobox", { name: "Search skills" }).fill("Zorblang");
  await page.getByRole("button", { name: /Can't find it\? Report/ }).click();
  await page.getByRole("button", { name: "Report skill" }).click();
  await expect(mine.getByText("Zorblang")).toBeVisible();
  await expect(mine.getByText("Pending review")).toBeVisible();

  await page.getByRole("button", { name: "Continue" }).click();
  await finishOnboarding(page);
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: "Submit profile" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Alice" })).toBeVisible();
});

test("onboarding with a resume, then GitHub through OAuth", async () => {
  const { makePdf } = await import("../../prisma/seed-data/pdf");
  const { page } = bob;
  await page.goto("/onboarding");
  await page.getByRole("button", { name: /I have a resume/ }).click();
  await page.locator('input[name="resume"]').setInputFiles({
    name: "bob.pdf",
    mimeType: "application/pdf",
    buffer: makePdf([
      ["Bob Mehta", "bob@example.edu", "Education", "B.E. Computer Engineering, 2024 - 2028", "Skills", "Python, Django, PostgreSQL", "Experience", "Built a timetable service in Python and Django with PostgreSQL.", "Projects", "Campus map"],
    ]),
  });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByText(/\d+ skills found\./)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Continue" }).click();

  await step(page, "Add your skills");
  await page.getByRole("button", { name: /^Add all/ }).click();
  await expect(page.getByRole("region", { name: "Your skills" }).getByText("Django")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await finishOnboarding(page);

  await page.getByRole("link", { name: "Connect GitHub" }).click();
  await expect(page.getByText("Connected as @e2e-octocat")).toBeVisible();
  await expect(page.getByText(/found in 2 public repositories/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Submit profile" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Bob" })).toBeVisible();

  await page.goto("/profile/grid");
  await expect(scoreRow(page, "Python")).toContainText("Verified");
  // Only the owner's own repositories count, so the fork's C is nowhere.
  await expect(scoreRow(page, "C")).toHaveCount(0);

  await page.goto(`/hackathons/${hackathon.slug}`);
  await page.getByRole("button", { name: "I'm looking for a team" }).click();
  await expect(page.getByRole("button", { name: "Stop looking" })).toBeVisible();
});

test("a lead starts a team and is recommended the person who fills the gap", async () => {
  const { page } = alice;
  await page.goto(`/hackathons/${hackathon.slug}`);
  await page.getByLabel("Team name").fill("Monsoon Makers");
  await pickSkill(page, "Skills you're looking for", "Python");
  await page.getByLabel("How much you need Python").selectOption("3");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByRole("heading", { name: "Monsoon Makers" })).toBeVisible();

  const suggestion = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Bob Mehta" }) }).filter({ hasText: /match \d+\/100/ });
  await expect(suggestion).toContainText("Suggested pick");
  await suggestion.getByRole("button", { name: "Invite to Monsoon Makers" }).click();
  await expect(suggestion.getByText("Invite pending").or(suggestion.getByText("Invited to Monsoon Makers."))).toBeVisible();
});

test("the invited person is told, accepts, and is on the team", async () => {
  const { page } = bob;
  await page.goto("/notifications");
  await expect(page.getByText("Alice Rao invited you to Monsoon Makers")).toBeVisible();
  await page.goto("/invites");
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await page.goto("/teams");
  await expect(page.getByRole("heading", { name: "Monsoon Makers" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Alice Rao" })).toBeVisible();
});

test("someone else finds the listed team and asks to join; the lead accepts", async () => {
  await cara.page.goto("/dashboard/teams");
  await cara.page.getByRole("button", { name: "Request to join" }).click();
  await expect(cara.page.getByText("Requested")).toBeVisible();

  await alice.page.goto("/invites");
  await alice.page.getByRole("button", { name: "Accept" }).click();
  await expect(alice.page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await alice.page.goto(`/hackathons/${hackathon.slug}`);
  await expect(alice.page.getByText("3 of 3")).toBeVisible();
  // Full, so there is nobody left to recommend.
  await expect(alice.page.getByText("Recommended teammates")).toHaveCount(0);
});

async function rate(from: Person, mate: string, skill: string, stars: string, comment: string) {
  const { page } = from;
  await page.goto(`/hackathons/${hackathon.slug}/feedback`);
  await page.getByRole("navigation", { name: "Teammates" }).getByRole("button", { name: mate }).click();
  await step(page, mate);
  await page.getByRole("radiogroup", { name: skill, exact: true }).getByRole("radio", { name: stars }).click();
  await page.getByLabel("Comment (optional)").fill(comment);
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("navigation", { name: "Teammates" }).getByRole("button", { name: mate })).toContainText("Rated");
}

test("after the hackathon, teammates rate each other and scores move", async () => {
  await alice.page.goto(`/hackathons/${hackathon.slug}/feedback`);
  await expect(alice.page.getByRole("radiogroup")).toHaveCount(0); // not while it's running

  await db.hackathon.update({ where: { id: hackathon.id }, data: { endsAt: new Date(Date.now() - 60_000) } });
  const scoreOf = async (who: Person, skill: string) => {
    await who.page.goto("/profile/grid");
    return Number(await scoreRow(who.page, skill).getByRole("cell").last().innerText());
  };
  const before = { bob: await scoreOf(bob, "Django"), alice: await scoreOf(alice, "React") };

  await rate(alice, "Bob Mehta", "Django", "5, ", "Shipped the API in a day.");
  await rate(cara, "Bob Mehta", "Django", "4, ", "Clear about trade-offs.");
  await rate(bob, "Alice Rao", "React", "5, ", "Great at splitting work.");

  await expect.poll(() => scoreOf(bob, "Django"), { timeout: 30_000 }).toBeGreaterThan(before.bob);
  await expect(scoreRow(bob.page, "Django")).toContainText("Verified"); // two teammates agree
  await expect.poll(() => scoreOf(alice, "React"), { timeout: 30_000 }).toBeGreaterThan(before.alice);
  await expect(scoreRow(alice.page, "React")).not.toContainText("Verified"); // one isn't enough

  await bob.page.goto("/notifications");
  await expect(bob.page.getByText("A teammate gave you feedback").first()).toBeVisible();
  await bob.page.goto("/profile/feedback");
  await expect(bob.page.getByText("Shipped the API in a day.")).toBeVisible();
  // Feedback is anonymous to the person who gets it. (Cara is still named under
  // "Waiting for your feedback": that's Bob's own to-do list.)
  for (const title of ["Skills teammates rated", "Comments"]) {
    await expect(bob.page.locator("section").filter({ hasText: title })).not.toContainText(/Alice|Cara/);
  }
});

test("an admin approves the skill request and the reporter gets the skill", async () => {
  await alice.page.goto("/admin/skill-requests");
  await expect(alice.page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  const { page } = admin;
  await page.goto("/admin/skill-requests");
  await page.getByRole("article").filter({ hasText: "Zorblang" }).getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("article").filter({ hasText: "Zorblang" })).toHaveCount(0);

  await alice.page.goto("/profile/skills");
  await expect(alice.page.getByRole("region", { name: "Your skills" }).getByRole("radiogroup", { name: "Zorblang" })).toBeVisible();
  await alice.page.goto("/notifications");
  await expect(alice.page.getByText("Your skill request was reviewed")).toBeVisible();
});

test("no page logged a script error, a blocked resource or a server error", () => {
  expect([alice, bob, cara, admin].flatMap((p) => p.problems)).toEqual([]);
});
