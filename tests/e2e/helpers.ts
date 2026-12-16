import { randomUUID } from "node:crypto";

import { expect, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { BASE_URL } from "./env";

export const db = new PrismaClient();
const HOUR_MS = 3_600_000;

/**
 * Google's consent screen can't run in a test. The account and its session
 * are written to the database the way Auth.js does after Google says yes, and
 * the browser gets the cookie. The app has no test-only way in.
 */
export async function signedInPage(
  browser: Browser,
  name: string,
  opts: { admin?: boolean; onboarded?: boolean; viewport?: { width: number; height: number }; timezoneId?: string } = {},
): Promise<{ page: Page; id: string; problems: string[] }> {
  const user = await db.user.create({
    data: {
      name,
      email: `${name.toLowerCase().replaceAll(" ", ".")}.${randomUUID().slice(0, 6)}@example.edu`,
      role: opts.admin ? "ADMIN" : "USER",
      ...(opts.onboarded ? { profile: { create: { onboardingCompletedAt: new Date(), availability: "BOTH" as const } } } : {}),
    },
    select: { id: true },
  });
  return { id: user.id, ...(await openAs(browser, user.id, opts)) };
}

/** A new browser signed in to an account that already exists. */
export async function openAs(
  browser: Browser,
  userId: string,
  opts: { viewport?: { width: number; height: number }; timezoneId?: string } = {},
): Promise<{ page: Page; problems: string[] }> {
  const sessionToken = randomUUID();
  await db.session.create({ data: { sessionToken, userId, expires: new Date(Date.now() + 24 * HOUR_MS) } });
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: opts.viewport ?? { width: 1280, height: 900 }, timezoneId: opts.timezoneId });
  await context.addCookies([{ name: "authjs.session-token", value: sessionToken, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  return { page, problems: watch(page) };
}

/** Collects script errors and blocked resources. Tests assert it stays empty. */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
  page.on("console", (m) => {
    if ((m.type() === "error" || /hydrat/i.test(m.text())) && !/Failed to load resource/.test(m.text())) problems.push(`${page.url()}: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
  });
  return problems;
}

export async function makeHackathon(name: string) {
  return db.hackathon.create({
    data: {
      slug: name.toLowerCase().replaceAll(" ", "-"),
      name,
      startsAt: new Date(Date.now() - HOUR_MS),
      endsAt: new Date(Date.now() + 48 * HOUR_MS),
      teamSizeMax: 3,
    },
  });
}

/** Picks a skill from the search box with the given label. */
export async function pickSkill(page: Page, label: string, skill: string) {
  await page.getByRole("combobox", { name: label }).fill(skill);
  await page.getByRole("option", { name: skill }).first().click();
}

export const step = (page: Page, title: string) => expect(page.getByRole("heading", { name: title })).toBeVisible();

/** Waits for a notification. The worker delivers in the background and the page doesn't refresh itself. */
export async function told(page: Page, text: string) {
  await expect(async () => {
    await page.goto("/notifications");
    await expect(page.getByText(text).first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30_000 });
}
