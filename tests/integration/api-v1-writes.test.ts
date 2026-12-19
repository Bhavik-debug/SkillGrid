import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as adminHackathon from "@/app/api/v1/admin/hackathons/[id]/route";
import * as adminHackathons from "@/app/api/v1/admin/hackathons/route";
import * as skillRequest from "@/app/api/v1/admin/skill-requests/[key]/route";
import * as skillRequests from "@/app/api/v1/admin/skill-requests/route";
import * as adminUser from "@/app/api/v1/admin/users/[id]/route";
import * as adminUsers from "@/app/api/v1/admin/users/route";
import * as developers from "@/app/api/v1/developers/route";
import * as feedback from "@/app/api/v1/feedback/route";
import * as pendingFeedback from "@/app/api/v1/feedback/pending/route";
import * as health from "@/app/api/v1/health/route";
import * as invite from "@/app/api/v1/invites/[id]/[action]/route";
import * as myFeedback from "@/app/api/v1/me/feedback/route";
import * as profile from "@/app/api/v1/me/profile/route";
import * as resumes from "@/app/api/v1/me/resumes/route";
import * as me from "@/app/api/v1/me/route";
import * as mySkill from "@/app/api/v1/me/skills/[slug]/route";
import * as mySkills from "@/app/api/v1/me/skills/route";
import * as myRequests from "@/app/api/v1/me/skill-requests/route";
import * as ready from "@/app/api/v1/ready/route";
import * as skills from "@/app/api/v1/skills/route";
import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { RESUME_PAGES, makePdf } from "../helpers/pdf";
import { createUser, giveScores, makeHackathon, resetDb, signInAs } from "./helpers";

const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
beforeEach(async () => {
  await resetDb();
  await invalidate("hackathons");
  await invalidate("catalog");
  signInAs(null);
});
afterAll(() => prisma.$disconnect());

type Handler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
async function call<P = Record<string, never>>(handler: Handler<P>, method: string, opts: { params?: P; body?: unknown; query?: string } = {}) {
  const res = await handler(
    new NextRequest(`${ORIGIN}/api/v1/x${opts.query ?? ""}`, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json" },
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    }),
    { params: Promise.resolve(opts.params ?? ({} as P)) },
  );
  return { status: res.status, ...(await res.json()) };
}
const admin = async () => {
  const a = await createUser({ admin: true, onboarded: true });
  signInAs(a);
  return a;
};

describe("profile and skills", () => {
  it("changes only what is sent, clears with null and refuses unsafe links", async () => {
    signInAs(await createUser({ onboarded: true }));
    const full = { bio: "Hi", interestTags: ["Backend"], availability: "WEEKENDS", timeZone: "Asia/Kolkata", projectLinks: ["https://a.dev"] };
    expect((await call(profile.PATCH, "PATCH", { body: full })).status).toBe(200);
    const r = await call(profile.PATCH, "PATCH", { body: { bio: null } });
    expect(r.data).toMatchObject({ bio: null, availability: "WEEKENDS", timeZone: "Asia/Kolkata", projectLinks: ["https://a.dev/"] });
    // Removing the last link works too (BUG-03).
    expect((await call(profile.PATCH, "PATCH", { body: { projectLinks: [] } })).data.projectLinks).toEqual([]);
    for (const body of [{}, { projectLinks: ["javascript:alert(1)"] }, { timeZone: "Mars/X" }, { role: "ADMIN" }, { interestTags: [] }]) {
      expect((await call(profile.PATCH, "PATCH", { body })).status, JSON.stringify(body)).toBe(422);
    }
  });

  it("adds, rates, reads and removes a skill", async () => {
    signInAs(await createUser());
    const params = { slug: "react" };
    expect((await call(mySkill.PUT, "PUT", { params, body: { level: "ADVANCED" } })).data).toMatchObject({ slug: "react", level: "ADVANCED" });
    expect((await call(mySkill.PUT, "PUT", { params, body: { level: "BEGINNER" } })).status).toBe(200);
    expect((await call(mySkills.GET, "GET")).data).toHaveLength(1);
    expect((await call(mySkill.PUT, "PUT", { params: { slug: "no-such" }, body: { level: "ADVANCED" } })).status).toBe(404);
    expect((await call(mySkill.PUT, "PUT", { params, body: { level: "GURU" } })).status).toBe(422);
    expect((await call(mySkill.DELETE, "DELETE", { params })).status).toBe(200);
    expect((await call(mySkill.DELETE, "DELETE", { params })).status).toBe(404);
  });

  it("searches the catalog: total is the number of matches (BUG-07)", async () => {
    signInAs(await createUser());
    const r = await call(skills.GET, "GET", { query: "?q=react&limit=1" });
    expect(r.data).toHaveLength(1);
    expect(r.meta.total).toBeGreaterThan(1);
    expect(r.meta.total).toBeLessThan(r.meta.catalogSize);
    expect((await call(skills.GET, "GET", { query: "?q=zzzzzz" })).meta.total).toBe(0);
  });

  it("uploads a resume as multipart and refuses anything else", async () => {
    const u = await createUser();
    signInAs(u);
    const post = (body: BodyInit, headers: Record<string, string> = {}) =>
      resumes.POST(new NextRequest(`${ORIGIN}/api/v1/me/resumes`, { method: "POST", headers: { origin: ORIGIN, ...headers }, body }), { params: Promise.resolve({}) });
    const fd = new FormData();
    fd.set("resume", new File([new Uint8Array(makePdf(RESUME_PAGES))], "cv.pdf", { type: "application/pdf" }));
    expect((await post(fd)).status).toBe(201);
    expect((await post("{}", { "content-type": "application/json" })).status).toBe(400);
    expect((await post("x", { "content-length": "99999999" })).status).toBe(422);
    await drain();
    expect((await call(resumes.GET, "GET")).data).toMatchObject([{ status: "DONE", active: true }]);
  });
});

describe("invites", () => {
  it("answers an unknown action with 422 and an unknown invite with 404 (BUG-08)", async () => {
    signInAs(await createUser({ onboarded: true }));
    expect((await call(invite.POST, "POST", { params: { id: "x", action: "explode" } })).status).toBe(422);
    expect((await call(invite.POST, "POST", { params: { id: "x", action: "accept" } })).status).toBe(404);
  });
});

describe("discovery", () => {
  it("pages by cursor without repeats, sorts by verified evidence, hides suspended people", async () => {
    const people = [];
    for (let i = 0; i < 7; i++) {
      const u = await createUser({ onboarded: true });
      await giveScores(u.id, { react: { score: 40, verified: i % 2 === 0 }, python: { score: 10 + i, verified: i === 6 } }, { evidenceScore: 30 });
      people.push(u.id);
    }
    const hidden = await createUser({ onboarded: true });
    await giveScores(hidden.id, { react: 99 });
    await prisma.user.update({ where: { id: hidden.id }, data: { suspendedAt: new Date() } });
    const viewer = await createUser({ onboarded: true });
    signInAs(viewer);

    for (const sort of ["score", "verified", "active"]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: { data: { userId: string }[]; meta: { nextCursor: string | null } } = await call(developers.GET, "GET", {
          query: `?sort=${sort}&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        });
        seen.push(...page.data.map((d) => d.userId));
        cursor = page.meta.nextCursor;
      } while (cursor && seen.length < 50);
      expect([...seen].sort(), sort).toEqual([...people].sort());
      if (sort === "verified") expect(seen[0]).toBe(people[6]);
    }
    expect((await call(developers.GET, "GET", { query: "?cursor=garbage" })).status).toBeLessThan(500);
  });
});

describe("feedback", () => {
  async function finished() {
    const [a, b, c] = [await createUser({ onboarded: true }), await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const h = await makeHackathon({ startsInDays: -3, endsInDays: -1 });
    const team = await prisma.team.create({ data: { hackathonId: h.id, name: "T", createdById: a.id } });
    for (const u of [a, b, c]) await prisma.teamMember.create({ data: { teamId: team.id, userId: u.id, hackathonId: h.id, role: u === a ? "LEAD" : "MEMBER" } });
    await giveScores(c.id, { react: 10 });
    const react = await prisma.skill.findUniqueOrThrow({ where: { slug: "react" } });
    await prisma.userSkill.create({ data: { userId: c.id, skillId: react.id, level: "ADVANCED" } });
    return { a, b, c, h };
  }
  const rate = (hackathon: string, toUserId: string, rating: number, comment?: string) =>
    call(feedback.POST, "POST", { body: { hackathon, toUserId, ratings: [{ slug: "react", rating }], comment } });

  it("verifies a skill after two teammates, and never says who they were", async () => {
    const { a, b, c, h } = await finished();
    signInAs(a);
    expect((await call(pendingFeedback.GET, "GET")).data).toHaveLength(1);
    expect((await rate(h.slug, c.id, 5, "Shipped the login flow")).status).toBe(201);
    const verified = async () => (await prisma.skillScore.findFirstOrThrow({ where: { userId: c.id } })).verified;
    expect(await verified()).toBe(false);
    signInAs(b);
    await rate(h.slug, c.id, 4);
    expect(await verified()).toBe(true);

    signInAs(c);
    const mine = await call(myFeedback.GET, "GET");
    expect(mine.data.skills).toEqual([{ slug: "react", name: "React", rating: 4.5, raters: 2, verified: true }]);
    expect(mine.data.comments).toEqual([{ id: expect.any(String), body: "Shipped the login flow", hackathon: h.name, month: expect.stringMatching(/^\d{4}-\d{2}$/) }]);
    const row = await prisma.feedbackComment.findFirstOrThrow();
    const text = JSON.stringify(mine);
    for (const leak of [a.id, b.id, a.email, b.email, row.id]) expect(text).not.toContain(leak);
  });

  it("a double submit leaves one rating", async () => {
    const { a, c, h } = await finished();
    signInAs(a);
    const all = await Promise.all([1, 2, 3, 4, 5].map((n) => rate(h.slug, c.id, n, `take ${n}`)));
    expect(all.every((r) => r.status === 201)).toBe(true);
    expect(await prisma.peerFeedback.count()).toBe(1);
    expect(await prisma.feedbackComment.count()).toBe(1);
    expect(await prisma.evidenceRecord.count({ where: { userId: c.id, source: "PEER_FEEDBACK" } })).toBe(1);
  });

  it("refuses strangers, yourself and out-of-range ratings", async () => {
    const { a, c, h } = await finished();
    signInAs(await createUser({ onboarded: true }));
    expect((await rate(h.slug, c.id, 5)).status).toBe(403);
    signInAs(a);
    expect((await rate(h.slug, a.id, 5)).status).toBe(403);
    expect((await rate(h.slug, c.id, 6)).status).toBe(422);
    expect((await rate("no-such-hackathon", c.id, 5)).status).toBe(404);
  });
});

describe("admin", () => {
  const body = (over = {}) => ({
    name: "Winter Hack",
    startsAt: new Date(Date.now() + DAY).toISOString(),
    endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
    teamSizeMin: 2,
    teamSizeMax: 4,
    ...over,
  });

  it("creates, edits and hides a hackathon, with an audit trail", async () => {
    await admin();
    const made = await call(adminHackathons.POST, "POST", { body: body() });
    expect(made.status).toBe(201);
    const params = { id: made.data.id };
    const edited = await call(adminHackathon.PUT, "PUT", { params, body: body({ name: "Winter Hack 2", teamSizeMax: 5 }) });
    expect(edited.data).toMatchObject({ name: "Winter Hack 2", slug: made.data.slug });
    expect((await call(adminHackathon.PATCH, "PATCH", { params, body: { visibility: "HIDDEN" } })).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityType: "hackathon", entityId: params.id } })).toBe(3);
    expect((await call(adminHackathons.POST, "POST", { body: body({ endsAt: new Date(0).toISOString() }) })).status).toBe(422);
    expect((await call(adminHackathons.POST, "POST", { body: body({ url: "javascript:alert(1)" }) })).status).toBe(422);
    expect((await call(adminHackathon.PUT, "PUT", { params: { id: "nope" }, body: body() })).status).toBe(404);
  });

  it("suspends and reinstates: signed out at once, can't come back, audited", async () => {
    const u = await createUser({ onboarded: true });
    await prisma.session.create({ data: { sessionToken: "s1", userId: u.id, expires: new Date(Date.now() + DAY) } });
    const a = await admin();
    const params = { id: u.id };
    expect((await call(adminUser.PATCH, "PATCH", { params, body: { action: "suspend", reason: "Spam invites" } })).status).toBe(200);
    expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
    signInAs(u);
    expect((await call(mySkills.GET, "GET")).status).toBe(401);
    signInAs(a);
    expect((await call(adminUsers.GET, "GET", { query: "?filter=suspended" })).data).toHaveLength(1);
    expect((await call(adminUser.PATCH, "PATCH", { params, body: { action: "reinstate" } })).status).toBe(200);
    signInAs(u);
    expect((await call(mySkills.GET, "GET")).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityId: u.id } })).toBe(2);
  });

  it("can't lock itself out", async () => {
    const a = await admin();
    expect((await call(adminUser.PATCH, "PATCH", { params: { id: a.id }, body: { action: "set_role", role: "USER" } })).status).toBe(409);
    const other = await createUser();
    await prisma.user.update({ where: { id: other.id }, data: { role: "ADMIN" } });
    expect((await call(adminUser.PATCH, "PATCH", { params: { id: other.id }, body: { action: "suspend", reason: "because" } })).status).toBe(409);
  });

  it("runs a skill request from report to catalog, or rejects it with a reason the person sees", async () => {
    const u = await createUser({ onboarded: true });
    signInAs(u);
    expect((await call(myRequests.POST, "POST", { body: { name: "Zigzag Lang", level: "INTERMEDIATE" } })).status).toBe(201);
    expect((await call(myRequests.POST, "POST", { body: { name: "Fizzbuzzer", level: "BEGINNER" } })).status).toBe(201);
    expect((await call(myRequests.POST, "POST", { body: { name: "ReactJS", level: "BEGINNER" } })).data).toMatchObject({ status: "exists", skill: { slug: "react" } });

    await admin();
    const queue = (await call(skillRequests.GET, "GET")).data as { key: string }[];
    expect(queue).toHaveLength(2);
    const key = (s: string) => queue.find((g) => g.key.includes(s))!.key;
    expect((await call(skillRequest.POST, "POST", { params: { key: key("zigzag") }, body: { decision: "approve", name: "Zigzag Lang", category: "LANGUAGE" } })).status).toBe(200);
    expect((await call(skillRequest.POST, "POST", { params: { key: key("fizz") }, body: { decision: "reject", reason: "Not a skill" } })).status).toBe(200);
    // Deciding again (two admins, or a double click) is harmless and reaches nobody twice.
    expect((await call(skillRequest.POST, "POST", { params: { key: key("fizz") }, body: { decision: "reject", reason: "Not a skill" } })).data.users).toBe(0);
    await drain();
    const notes = await prisma.notification.findMany({ where: { userId: u.id } });
    expect(notes.map((n) => n.body).join()).toContain("Not a skill");
    expect(await prisma.userSkill.count({ where: { userId: u.id } })).toBe(2);
  });
});

describe("account deletion", () => {
  it("needs the phrase, removes everything personal and keeps ratings given, unnamed", async () => {
    const [u, mate] = [await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const past = await makeHackathon({ startsInDays: -3, endsInDays: -1 });
    const open = await makeHackathon();
    const oldTeam = await prisma.team.create({ data: { hackathonId: past.id, name: "Old", createdById: u.id } });
    const newTeam = await prisma.team.create({ data: { hackathonId: open.id, name: "New", createdById: u.id } });
    for (const [team, h] of [[oldTeam, past], [newTeam, open]] as const) {
      await prisma.teamMember.create({ data: { teamId: team.id, userId: u.id, hackathonId: h.id, role: "LEAD" } });
      await prisma.teamMember.create({ data: { teamId: team.id, userId: mate.id, hackathonId: h.id } });
    }
    const react = await prisma.skill.findUniqueOrThrow({ where: { slug: "react" } });
    await prisma.userSkill.create({ data: { userId: mate.id, skillId: react.id, level: "BEGINNER" } });
    signInAs(u);
    await call(feedback.POST, "POST", { body: { hackathon: past.slug, toUserId: mate.id, ratings: [{ slug: "react", rating: 4 }], comment: "Solid" } });

    expect((await call(me.DELETE, "DELETE", { body: { confirm: "yes" } })).status).toBe(422);
    expect(await prisma.user.count({ where: { id: u.id } })).toBe(1);
    expect((await call(me.DELETE, "DELETE", { body: { confirm: "Delete my account" } })).status).toBe(200);

    expect(await prisma.user.count({ where: { id: u.id } })).toBe(0);
    const rating = await prisma.peerFeedback.findFirstOrThrow();
    expect(rating).toMatchObject({ toUserId: mate.id, fromUserId: null, rating: 4 });
    expect(rating.formerRater).not.toBe(u.id);
    expect((await prisma.teamMember.findFirstOrThrow({ where: { teamId: newTeam.id } }))).toMatchObject({ userId: mate.id, role: "LEAD" });
    await drain();
    expect(await prisma.notification.count({ where: { userId: mate.id, type: "TEAM_LEAD_CHANGED" } })).toBe(1);
    // Nothing anywhere still says who it was.
    const tables = await prisma.$queryRaw<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`;
    for (const { t } of tables) {
      const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}" x WHERE x::text LIKE $1`, `%${u.email}%`);
      expect(Number(n), t).toBe(0);
    }
  });

  it("won't delete the only admin", async () => {
    await admin();
    expect((await call(me.DELETE, "DELETE", { body: { confirm: "delete my account" } })).status).toBe(409);
  });
});

describe("parallel team creation", () => {
  it("one person clicking twice gets one team", async () => {
    const { POST } = await import("@/app/api/v1/teams/route");
    signInAs(await createUser({ onboarded: true }));
    const h = await makeHackathon();
    const results = await Promise.all(["A team", "B team", "C team"].map((name) => call(POST, "POST", { body: { hackathonId: h.id, name } })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.team.count()).toBe(1);
  });

  it("two people can't take the same team name", async () => {
    const { createTeam } = await import("@/lib/teams");
    const [a, b, h] = [await createUser({ onboarded: true }), await createUser({ onboarded: true }), await makeHackathon()];
    const results = await Promise.all([a, b].map((u) => createTeam(u.id, h.id, { name: "Same Name", lookingFor: [] })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe("health", () => {
  it("liveness and readiness answer without a session", async () => {
    expect((await health.GET()).status).toBe(200);
    const r = await ready.GET();
    expect(r.status).toBe(200);
    expect(JSON.stringify(await r.json())).not.toMatch(/postgres(ql)?:\/\//);
  });

  it("isn't ready while required configuration is missing", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    try {
      const r = await ready.GET();
      expect(r.status).toBe(503);
      expect(await r.json()).toMatchObject({ status: "unavailable", configErrors: 1 });
      expect((await health.GET()).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
