import { expect, test, type Page } from "@playwright/test";

import { db, makeHackathon, signedInPage, told } from "./helpers";

// What journey.spec.ts doesn't show: the ways an invite or a membership ends.
test.afterAll(() => db.$disconnect());

const invitation = (page: Page, text: string) => page.getByRole("listitem").filter({ hasText: text });

test("decline, cancel, hand over, remove and leave, each seen by the other side", async ({ browser }) => {
  test.setTimeout(180_000);
  const hackathon = await makeHackathon("Two Sided Hack");
  const lead = await signedInPage(browser, "Lena Lead", { onboarded: true });
  const mate = await signedInPage(browser, "Milo Mate", { onboarded: true });
  await db.participation.create({ data: { userId: mate.id, hackathonId: hackathon.id } });

  await lead.page.goto(`/hackathons/${hackathon.slug}`);
  await lead.page.getByLabel("Team name").fill("Two Sides");
  await lead.page.getByRole("button", { name: "Create team" }).click();
  await expect(lead.page.getByRole("heading", { name: "Two Sides" })).toBeVisible();
  const invite = async () => {
    await lead.page.goto(`/developers/${mate.id}`);
    await lead.page.getByRole("button", { name: /^Invite/ }).first().click();
    await expect.poll(() => db.teamInvite.count({ where: { userId: mate.id, status: "PENDING" } })).toBe(1);
  };

  // Declined
  await invite();
  await mate.page.goto("/invites");
  await invitation(mate.page, "Lena Lead invited you to join.").getByRole("button", { name: "Decline" }).click();
  await expect(invitation(mate.page, "Lena Lead invited you to join.")).toHaveCount(0);
  await told(lead.page, "Your invite to Two Sides was declined");
  await lead.page.goto("/invites");
  await expect(lead.page.getByText("Declined", { exact: true })).toBeVisible();

  // Cancelled: an invite page left open can no longer accept it.
  await invite();
  await mate.page.goto("/invites");
  await expect(mate.page.getByRole("button", { name: "Accept" })).toBeVisible();
  await lead.page.goto("/invites");
  await lead.page.getByRole("button", { name: "Cancel" }).click();
  await expect(lead.page.getByText("Cancelled", { exact: true })).toBeVisible();
  await mate.page.getByRole("button", { name: "Accept" }).click();
  await expect(mate.page.getByRole("alert").filter({ hasText: "no longer open" })).toBeVisible();

  // Accepted, then the lead hands over, and the new lead removes the old one.
  await invite();
  await mate.page.goto("/invites");
  await mate.page.getByRole("button", { name: "Accept" }).click();
  await expect(mate.page.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await lead.page.goto(`/hackathons/${hackathon.slug}`);
  await lead.page.getByRole("button", { name: "Make lead" }).click();
  await expect.poll(() => db.teamMember.count({ where: { userId: mate.id, role: "LEAD" } })).toBe(1);
  await expect(lead.page.getByRole("button", { name: "Make lead" })).toHaveCount(0);
  await mate.page.goto(`/hackathons/${hackathon.slug}`);
  await mate.page.getByRole("button", { name: "Remove" }).click();
  await mate.page.getByRole("button", { name: "Confirm remove" }).click();
  await expect.poll(() => db.teamMember.count({ where: { userId: lead.id } })).toBe(0);
  await expect(mate.page.getByRole("button", { name: "Make lead" })).toHaveCount(0);
  await lead.page.goto("/teams");
  await expect(lead.page.getByRole("heading", { name: "Two Sides" })).toHaveCount(0);
  await told(lead.page, "You were removed from Two Sides");

  // Leaving as the last member closes the team.
  await mate.page.goto(`/hackathons/${hackathon.slug}`);
  await mate.page.getByRole("button", { name: "Leave team" }).click();
  await expect.poll(() => db.team.count({ where: { hackathonId: hackathon.id } })).toBe(0);
  await expect(mate.page.getByRole("button", { name: "Create team" })).toBeVisible();
  expect([...lead.problems, ...mate.problems]).toEqual([]);
});

test("a join request can be declined, and the person is told", async ({ browser }) => {
  const hackathon = await makeHackathon("Request Hack");
  const lead = await signedInPage(browser, "Rhea Lead", { onboarded: true });
  const asker = await signedInPage(browser, "Arun Asker", { onboarded: true });
  const team = await db.team.create({ data: { hackathonId: hackathon.id, name: "Picky", createdById: lead.id, listed: true } });
  await db.teamMember.create({ data: { teamId: team.id, userId: lead.id, hackathonId: hackathon.id, role: "LEAD" } });
  await asker.page.goto("/dashboard/teams?hackathon=request-hack");
  await asker.page.getByRole("button", { name: "Request to join" }).first().click();
  await expect(asker.page.getByText("Requested")).toBeVisible();
  await lead.page.goto("/invites");
  await invitation(lead.page, "Arun Asker asked to join.").getByRole("button", { name: "Decline" }).click();
  await expect(invitation(lead.page, "Arun Asker asked to join.")).toHaveCount(0);
  await told(asker.page, "Your request to join Picky was declined");
  await asker.page.goto("/teams");
  await expect(asker.page.getByRole("heading", { name: "Picky" })).toHaveCount(0);
  expect([...lead.problems, ...asker.problems]).toEqual([]);
});
