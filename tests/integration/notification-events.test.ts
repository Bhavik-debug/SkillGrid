import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { GET as listRoute } from "@/app/api/v1/notifications/route";
import { prisma } from "@/lib/prisma";
import { drain } from "@/lib/jobs/worker";
import { deliverNotification, markRead, setPreferences, unreadCount } from "@/lib/notifications";
import { sendHackathonReminders } from "@/lib/hackathon-reminders";
import { approveGroup, listReviewQueue } from "@/lib/skill-review";
import { reportSkill } from "@/lib/skill-requests";
import { submitFeedback } from "@/lib/peer-feedback";
import { acceptInvite, createTeam, declineInvite, expireInvites, inviteToTeam, leaveTeam, removeMember, requestToJoin, transferLead } from "@/lib/teams";
import { NextRequest } from "next/server";
import { createUser, giveScores, makeHackathon, resetDb, signInAs } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const DAY = 86_400_000;
type Person = { id: string };
const person = () => createUser({ onboarded: true });
const ok = async (p: Promise<{ ok: boolean }>) => expect(await p).toMatchObject({ ok: true });
const pending = (teamId: string, userId: string) => prisma.teamInvite.findFirstOrThrow({ where: { teamId, userId, status: "PENDING" } });

async function team(lead: Person, opts: Parameters<typeof makeHackathon>[0] = {}) {
  const hackathon = await makeHackathon(opts);
  const res = await createTeam(lead.id, hackathon.id, { name: "Crew", lookingFor: [], listed: true });
  if (!res.ok) throw new Error(res.error);
  return { teamId: res.teamId, hackathon };
}
async function member(lead: Person, teamId: string, who: Person) {
  await ok(inviteToTeam(lead.id, teamId, who.id));
  await ok(acceptInvite(who.id, (await pending(teamId, who.id)).id));
}
/** Who was told what by `act`, and nothing else. Also checks nothing is sent before the change commits. */
async function told(act: () => Promise<unknown>): Promise<string[]> {
  await drain();
  await prisma.notification.deleteMany();
  await act();
  expect(await prisma.notification.count()).toBe(0);
  expect(await prisma.job.count({ where: { type: "notification.send", status: "PENDING" } })).toBeGreaterThan(0);
  await drain();
  return (await prisma.notification.findMany()).map((n) => `${n.userId} ${n.type}`).sort();
}

describe("each event tells the right people", () => {
  it("invite, accepted invite", async () => {
    const [lead, mate, joiner] = [await person(), await person(), await person()];
    const { teamId } = await team(lead);
    await member(lead, teamId, mate);
    expect(await told(() => inviteToTeam(lead.id, teamId, joiner.id))).toEqual([`${joiner.id} TEAM_INVITE`]);
    const { id } = await pending(teamId, joiner.id);
    expect(await told(() => acceptInvite(joiner.id, id))).toEqual([`${lead.id} INVITE_ACCEPTED`, `${mate.id} TEAM_MEMBER_JOINED`].sort());
  });

  it("join request, accepted request, declined request", async () => {
    const [lead, a, b] = [await person(), await person(), await person()];
    const { teamId } = await team(lead);
    expect(await told(() => requestToJoin(a.id, teamId))).toEqual([`${lead.id} JOIN_REQUEST`]);
    const first = await pending(teamId, a.id);
    expect(await told(() => acceptInvite(lead.id, first.id))).toEqual([`${a.id} INVITE_ACCEPTED`, `${lead.id} TEAM_MEMBER_JOINED`].sort());
    await requestToJoin(b.id, teamId);
    const second = await pending(teamId, b.id);
    expect(await told(() => declineInvite(lead.id, second.id))).toEqual([`${b.id} INVITE_DECLINED`]);
  });

  it("declined and expired invites go back to whoever sent them", async () => {
    const [lead, a, b] = [await person(), await person(), await person()];
    const { teamId } = await team(lead, { endsInDays: 30 });
    await inviteToTeam(lead.id, teamId, a.id);
    const invite = await pending(teamId, a.id);
    expect(await told(() => declineInvite(a.id, invite.id))).toEqual([`${lead.id} INVITE_DECLINED`]);
    await inviteToTeam(lead.id, teamId, b.id);
    const { expiresAt, createdAt } = await pending(teamId, b.id);
    expect(expiresAt!.getTime() - createdAt.getTime()).toBeGreaterThan(7 * DAY - 60_000);
    expect(expiresAt!.getTime() - createdAt.getTime()).toBeLessThanOrEqual(7 * DAY + 60_000);
    expect(await expireInvites(new Date(Date.now() + 6.9 * DAY))).toEqual({ expired: 0 });
    expect(await told(() => expireInvites(new Date(Date.now() + 7.1 * DAY)))).toEqual([`${lead.id} INVITE_EXPIRED`]);
  });

  it("lead change, removal, leaving", async () => {
    const [lead, a, b] = [await person(), await person(), await person()];
    const { teamId } = await team(lead);
    await member(lead, teamId, a);
    await member(lead, teamId, b);
    expect(await told(() => transferLead(lead.id, teamId, a.id))).toEqual([`${a.id} TEAM_LEAD_CHANGED`]);
    expect(await told(() => removeMember(a.id, teamId, b.id))).toEqual([`${b.id} TEAM_MEMBER_REMOVED`]);
    expect(await told(() => leaveTeam(a.id, teamId))).toEqual([`${lead.id} TEAM_LEAD_CHANGED`, `${lead.id} TEAM_MEMBER_LEFT`].sort());
  });

  it("feedback and a reviewed skill request", async () => {
    const [a, b] = [await person(), await person()];
    const h = await makeHackathon({ startsInDays: -3, endsInDays: -1 });
    const t = await prisma.team.create({ data: { hackathonId: h.id, name: "Past", createdById: a.id } });
    await prisma.teamMember.createMany({ data: [a, b].map((u) => ({ teamId: t.id, hackathonId: h.id, userId: u.id })) });
    await giveScores(b.id, { react: 10 });
    const give = () => submitFeedback({ id: a.id, role: "USER", onboarded: true }, { id: h.id }, { toUserId: b.id, ratings: [{ slug: "react", rating: 4 }] });
    expect(await told(give)).toEqual([`${b.id} PEER_FEEDBACK_RECEIVED`]);
    await reportSkill(a.id, { rawName: "Blorpscript", level: "BEGINNER" });
    const [group] = await listReviewQueue();
    const admin = { id: b.id, role: "ADMIN" as const, onboarded: true };
    expect(await told(() => approveGroup(admin, group.key, { name: "Blorpscript", slug: "blorpscript", category: "LANGUAGE", aliases: "", strictMatch: false }))).toEqual([`${a.id} SKILL_REQUEST_RESOLVED`]);
  });

  it("a refused action tells nobody", async () => {
    const [lead, a] = [await person(), await person()];
    const { teamId } = await team(lead);
    await drain();
    expect((await inviteToTeam(a.id, teamId, lead.id)).ok).toBe(false);
    expect((await removeMember(a.id, teamId, lead.id)).ok).toBe(false);
    expect(await prisma.job.count({ where: { type: "notification.send", status: "PENDING" } })).toBe(0);
  });
});

describe("reading and choosing", () => {
  it("counts unread, marks one and all read, and never touches someone else's", async () => {
    const [a, b] = [await person(), await person()];
    for (const u of [a, a, b]) await deliverNotification({ userId: u.id, type: "TEAM_INVITE", title: "t", body: "b" });
    const mine = await prisma.notification.findMany({ where: { userId: a.id } });
    expect(await unreadCount(a.id)).toBe(2);
    expect(await markRead(b.id, [mine[0].id])).toBe(0);
    expect(await markRead(a.id, [mine[0].id])).toBe(1);
    expect(await unreadCount(a.id)).toBe(1);
    await markRead(a.id, "all");
    expect([await unreadCount(a.id), await unreadCount(b.id)]).toEqual([0, 1]);
  });

  it("obeys each type's in-app and email choice on its own", async () => {
    const u = await person();
    await setPreferences(u.id, [{ type: "TEAM_INVITE", inApp: false, email: true }, { type: "JOIN_REQUEST", inApp: true, email: false }]);
    await deliverNotification({ userId: u.id, type: "TEAM_INVITE", title: "invite", body: "b" });
    await deliverNotification({ userId: u.id, type: "JOIN_REQUEST", title: "request", body: "b" });
    expect((await prisma.notification.findMany()).map((n) => n.title)).toEqual(["request"]);
    expect((await prisma.job.findMany({ where: { type: "email.send" } })).map((j) => (j.payload as { subject: string }).subject)).toEqual(["invite"]);
  });
});

describe("times in a reminder (F-03)", () => {
  it("are stored as data and shown in each person's zone, in the API and in email", async () => {
    const [home, away] = [await person(), await person()];
    await prisma.profile.update({ where: { userId: away.id }, data: { timeZone: "America/New_York" } });
    const h = await makeHackathon({ startsInDays: 0.5 });
    await prisma.hackathon.update({ where: { id: h.id }, data: { startsAt: new Date("2030-12-17T03:30:00Z"), endsAt: new Date("2030-12-19T03:30:00Z") } });
    for (const u of [home, away]) {
      await prisma.participation.create({ data: { hackathonId: h.id, userId: u.id } });
      await setPreferences(u.id, [{ type: "HACKATHON_REMINDER", inApp: true, email: true }]);
    }
    await sendHackathonReminders(new Date("2030-12-16T12:00:00Z"));
    await drain({ max: 2 }); // the two notifications, not yet the emails
    const row = await prisma.notification.findFirstOrThrow({ where: { userId: home.id } });
    expect(row.data).toEqual({ hackathon: h.slug, startsAt: "2030-12-17T03:30:00.000Z" });

    const body = async (u: typeof home) => {
      signInAs(u);
      const res = await listRoute(new NextRequest("http://localhost:3000/api/v1/notifications"), { params: Promise.resolve({}) });
      return (await res.json()).data[0].body as string;
    };
    expect(await body(home)).toBe(`${h.name} starts on 17 Dec 2030, 9:00 am IST.`);
    expect(await body(away)).toMatch(/starts on 16 Dec 2030, 10:30 pm /);
    const emails = (await prisma.job.findMany({ where: { type: "email.send" } })).map((j) => (j.payload as { text: string }).text);
    expect(emails).toHaveLength(2);
    expect(emails.join()).toContain("9:00 am IST");
    expect(emails.join()).toContain("10:30 pm");
    expect(emails.join()).not.toContain("GMT.");
  });
});
