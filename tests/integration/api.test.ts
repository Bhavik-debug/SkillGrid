import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { GET as auditLogs } from "@/app/api/v1/admin/audit-logs/route";
import { GET as developers } from "@/app/api/v1/developers/route";
import { GET as developer } from "@/app/api/v1/developers/[id]/route";
import { GET as hackathons } from "@/app/api/v1/hackathons/route";
import { POST as inviteAction } from "@/app/api/v1/invites/[id]/[action]/route";
import { GET as myScore } from "@/app/api/v1/me/score/route";
import { POST as markRead } from "@/app/api/v1/notifications/read/route";
import { POST as analyze } from "@/app/api/v1/projects/analyze/route";
import { GET as recommendations } from "@/app/api/v1/teams/[id]/recommendations/route";
import { POST as invite } from "@/app/api/v1/teams/[id]/invites/route";
import { POST as createTeamRoute } from "@/app/api/v1/teams/route";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { createUser, giveScores, makeHackathon, resetDb, signInAs } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await invalidate("hackathons");
  signInAs(null);
});
afterAll(() => prisma.$disconnect());

const ORIGIN = "http://localhost:3000";
const get = (path: string) => new NextRequest(new URL(path, ORIGIN));
const send = (path: string, body: unknown, method = "POST", origin = ORIGIN) =>
  new NextRequest(new URL(path, ORIGIN), {
    method,
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
const ctx = <P,>(params: P) => ({ params: Promise.resolve(params) });
const none = ctx({});

describe("/api/v1 contract", () => {
  it("401s anonymous callers with the error envelope and a request id", async () => {
    const res = await hackathons(get("/api/v1/hackathons"), none);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: "UNAUTHENTICATED", requestId: expect.any(String) });
    expect(res.headers.get("x-request-id")).toBe(body.error.requestId);
  });

  it("403s users who haven't onboarded on member-only routes", async () => {
    signInAs(await createUser());
    expect((await developers(get("/api/v1/developers"), none)).status).toBe(403);
  });

  it("validates query strings (422 with field details)", async () => {
    signInAs(await createUser({ onboarded: true }));
    const res = await hackathons(get("/api/v1/hackathons?status=bogus&limit=999"), none);
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error.details.map((d: { path: string }) => d.path).sort()).toEqual(["limit", "status"]);
  });

  it("blocks cross-site writes (CSRF) before doing anything", async () => {
    const u = await createUser({ onboarded: true });
    signInAs(u);
    const h = await makeHackathon();
    const res = await createTeamRoute(send("/api/v1/teams", { hackathonId: h.id, name: "Evil" }, "POST", "https://evil.test"), none);
    expect(res.status).toBe(403);
    expect(await prisma.team.count()).toBe(0);
  });

  it("lists hackathons with keyset pagination", async () => {
    signInAs(await createUser({ onboarded: true }));
    for (let i = 0; i < 5; i++) await makeHackathon({ slug: `h${i}`, startsInDays: i + 1, endsInDays: i + 3 });
    const first = await (await hackathons(get("/api/v1/hackathons?limit=2&status=upcoming"), none)).json();
    expect(first.data.map((h: { slug: string }) => h.slug)).toEqual(["h0", "h1"]);
    const second = await (await hackathons(get(`/api/v1/hackathons?limit=2&status=upcoming&cursor=${first.meta.nextCursor}`), none)).json();
    expect(second.data.map((h: { slug: string }) => h.slug)).toEqual(["h2", "h3"]);
    const search = await (await hackathons(get("/api/v1/hackathons?q=h4&status=all"), none)).json();
    expect(search.data.map((h: { slug: string }) => h.slug)).toEqual(["h4"]);
  });

  it("runs the full team flow: create -> invite -> duplicate 409 -> accept -> recommendations", async () => {
    const lead = await createUser({ onboarded: true });
    const dev = await createUser({ onboarded: true });
    await giveScores(dev.id, { postgresql: { score: 70, verified: true } });
    const h = await makeHackathon();

    signInAs(lead);
    const created = await createTeamRoute(send("/api/v1/teams", { hackathonId: h.id, name: "API Team", lookingFor: ["postgresql"] }), none);
    expect(created.status).toBe(201);
    const { teamId } = (await created.json()).data;

    const recs = await (await recommendations(get(`/api/v1/teams/${teamId}/recommendations`), ctx({ id: teamId }))).json();
    expect(recs.data.ranked[0]).toMatchObject({ userId: dev.id, matched: [expect.objectContaining({ slug: "postgresql", verified: true })] });

    expect((await invite(send(`/api/v1/teams/${teamId}/invites`, { userId: dev.id }), ctx({ id: teamId }))).status).toBe(201);
    const dup = await invite(send(`/api/v1/teams/${teamId}/invites`, { userId: dev.id }), ctx({ id: teamId }));
    expect(dup.status).toBe(409);

    const inv = await prisma.teamInvite.findFirstOrThrow({ where: { teamId } });
    // The lead can't accept an invite addressed to someone else.
    expect((await inviteAction(send(`/api/v1/invites/${inv.id}/accept`, {}), ctx({ id: inv.id, action: "accept" }))).status).toBe(403);
    signInAs(dev);
    expect((await inviteAction(send(`/api/v1/invites/${inv.id}/accept`, {}), ctx({ id: inv.id, action: "accept" }))).status).toBe(200);
    expect(await prisma.teamMember.count({ where: { teamId } })).toBe(2);

    // A stranger can't read the team's recommendations.
    signInAs(await createUser({ onboarded: true }));
    expect((await recommendations(get(`/api/v1/teams/${teamId}/recommendations`), ctx({ id: teamId }))).status).toBe(403);
  });

  it("public profiles never include email or evidence payloads", async () => {
    const dev = await createUser({ onboarded: true });
    await giveScores(dev.id, { react: 50 });
    signInAs(await createUser({ onboarded: true }));
    const res = await developer(get(`/api/v1/developers/${dev.id}`), ctx({ id: dev.id }));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain(dev.email);
    expect(JSON.parse(text).data.skills[0]).toMatchObject({ slug: "react", score: 50 });
    expect((await developer(get("/api/v1/developers/missing"), ctx({ id: "missing" }))).status).toBe(404);
  });

  it("discovers developers by skill with a proficiency floor, ranked by score", async () => {
    const strong = await createUser({ onboarded: true });
    await giveScores(strong.id, { react: 90 });
    const weak = await createUser({ onboarded: true });
    await giveScores(weak.id, { react: 20 });
    signInAs(await createUser({ onboarded: true }));
    const all = await (await developers(get("/api/v1/developers?skill=react"), none)).json();
    expect(all.data.map((d: { userId: string }) => d.userId)).toEqual([strong.id, weak.id]);
    const floor = await (await developers(get("/api/v1/developers?skill=react&minScore=50"), none)).json();
    expect(floor.data.map((d: { userId: string }) => d.userId)).toEqual([strong.id]);
  });

  it("explains the caller's score", async () => {
    const u = await createUser({ onboarded: true });
    const react = await prisma.skill.findUniqueOrThrow({ where: { slug: "react" } });
    await prisma.userSkill.create({ data: { userId: u.id, skillId: react.id, level: "ADVANCED" } });
    signInAs(u);
    const body = await (await myScore(get("/api/v1/me/score"), none)).json();
    expect(body.data.skills[0]).toMatchObject({ slug: "react", score: 10, status: "claimed" });
  });

  it("bulk read accepts {all:true} or ids and rejects junk", async () => {
    const u = await createUser();
    signInAs(u);
    await prisma.notification.create({ data: { userId: u.id, type: "TEAM_INVITE", title: "t", body: "" } });
    expect((await markRead(send("/api/v1/notifications/read", { ids: [] }), none)).status).toBe(422);
    expect(await (await markRead(send("/api/v1/notifications/read", { all: true }), none)).json()).toEqual({ data: { updated: 1 } });
  });

  it("project analysis falls back to keywords without an LLM key, and is rate limited", async () => {
    signInAs(await createUser({ onboarded: true }));
    const description = "A realtime dashboard built with React and PostgreSQL, deployed on Docker";
    const res = await analyze(send("/api/v1/projects/analyze", { description }), none);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.method).toBe("keyword");
    expect(data.skills.map((s: { slug: string }) => s.slug)).toEqual(expect.arrayContaining(["react", "postgresql", "docker"]));
    expect(data.roles.map((r: { role: string }) => r.role)).toEqual(expect.arrayContaining(["Frontend", "Database"]));

    let last = 200;
    for (let i = 0; i < 6; i++) last = (await analyze(send("/api/v1/projects/analyze", { description }), none)).status;
    expect(last).toBe(429);
  });

  it("admin routes: 403 for users, 200 for admins (role from DB, bootstrapped from ADMIN_EMAILS)", async () => {
    signInAs(await createUser({ onboarded: true }));
    expect((await auditLogs(get("/api/v1/admin/audit-logs"), none)).status).toBe(403);

    const admin = await createUser({ admin: true });
    signInAs(admin);
    expect((await auditLogs(get("/api/v1/admin/audit-logs"), none)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).role).toBe("ADMIN");
    expect(await prisma.auditLog.count({ where: { action: "user.role_bootstrapped", entityId: admin.id } })).toBe(1);
  });
});
