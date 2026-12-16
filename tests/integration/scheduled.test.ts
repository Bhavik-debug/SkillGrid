import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as cronHackathons } from "@/app/api/cron/hackathons/route";
import { GET as cronJobs } from "@/app/api/cron/jobs/route";
import { sendHackathonReminders } from "@/lib/hackathon-reminders";
import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";

import { createUser, makeHackathon, resetDb } from "./helpers";

beforeEach(resetDb);
afterEach(() => vi.unstubAllEnvs());

const call = (handler: (req: NextRequest) => Promise<Response>, token?: string) =>
  handler(new NextRequest("http://localhost/api/cron/x", { headers: token === undefined ? {} : { authorization: token } }));

describe("cron routes", () => {
  it("refuse everything without the right secret, and everything when no secret is set", async () => {
    vi.stubEnv("CRON_SECRET", "right");
    for (const handler of [cronJobs, cronHackathons]) {
      for (const token of [undefined, "", "right", "Bearer wrong", "Bearer righ"]) expect((await call(handler, token)).status).toBe(401);
    }
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(cronJobs, "Bearer ")).status).toBe(401);
    expect(await prisma.job.count()).toBe(0);
  });

  it("run due jobs with the secret", async () => {
    vi.stubEnv("CRON_SECRET", "right");
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 })); // no live feeds
    try {
      const res = await call(cronJobs, "Bearer right");
      expect(res.status).toBe(200);
      expect(await prisma.job.count({ where: { status: "SUCCEEDED" } })).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("hackathon reminders", () => {
  it("tell each participant once, and only about hackathons starting within a day", async () => {
    const [looking, bystander] = [await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const soon = await makeHackathon({ startsInDays: 0.5, endsInDays: 3 });
    const later = await makeHackathon({ startsInDays: 5, endsInDays: 8 });
    for (const h of [soon, later]) await prisma.participation.create({ data: { hackathonId: h.id, userId: looking.id } });

    await sendHackathonReminders();
    await sendHackathonReminders();
    await drain();

    const got = await prisma.notification.findMany({ where: { type: "HACKATHON_REMINDER" } });
    expect(got.map((n) => [n.userId, n.link])).toEqual([[looking.id, `/hackathons/${soon.slug}`]]);
    expect(await prisma.notification.count({ where: { userId: bystander.id } })).toBe(0);
  });
});
