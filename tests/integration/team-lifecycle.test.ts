import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";
import { acceptInvite, createTeam, expireInvites, inviteToTeam, leaveTeam, listInvitesForUser, removeMember, requestToJoin, transferLead } from "@/lib/teams";
import { createUser, makeHackathon, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const user = () => createUser({ onboarded: true });

async function teamWith(lead: { id: string }, opts: { teamSizeMax?: number; endsInDays?: number } = {}) {
  const h = await makeHackathon(opts);
  const res = await createTeam(lead.id, h.id, { name: "Team", lookingFor: [], listed: true });
  if (!res.ok) throw new Error(res.error);
  return { hackathon: h, teamId: res.teamId };
}

async function join(lead: { id: string }, teamId: string, who: { id: string }) {
  expect(await inviteToTeam(lead.id, teamId, who.id)).toEqual({ ok: true });
  const inv = await prisma.teamInvite.findFirstOrThrow({ where: { teamId, userId: who.id, status: "PENDING" } });
  expect(await acceptInvite(who.id, inv.id)).toEqual({ ok: true });
}

describe("invite expiry", () => {
  it("sets an expiry on new invites, capped at the hackathon end", async () => {
    const lead = await user();
    const target = await user();
    const { teamId, hackathon } = await teamWith(lead, { endsInDays: 2 });
    await inviteToTeam(lead.id, teamId, target.id);
    const inv = await prisma.teamInvite.findFirstOrThrow({ where: { teamId } });
    expect(inv.expiresAt).toEqual(hackathon.endsAt);
  });

  it("refuses to accept an expired invite, marks it EXPIRED, and lets the lead invite again", async () => {
    const lead = await user();
    const target = await user();
    const { teamId } = await teamWith(lead);
    await inviteToTeam(lead.id, teamId, target.id);
    const inv = await prisma.teamInvite.findFirstOrThrow({ where: { teamId } });
    await prisma.teamInvite.update({ where: { id: inv.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect(await acceptInvite(target.id, inv.id)).toEqual({ ok: false, error: "This invite has expired." });
    expect((await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("EXPIRED");
    expect(await prisma.teamMember.count({ where: { teamId } })).toBe(1);
    expect(await inviteToTeam(lead.id, teamId, target.id)).toEqual({ ok: true });
  });

  it("hides expired-but-unswept invites from the invitee's list", async () => {
    const lead = await user();
    const target = await user();
    const { teamId } = await teamWith(lead);
    await inviteToTeam(lead.id, teamId, target.id);
    await prisma.teamInvite.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await listInvitesForUser(target.id)).toMe).toEqual([]);
    expect((await listInvitesForUser(lead.id)).sent[0].status).toBe("EXPIRED");
  });

  it("the sweep expires overdue rows and notifies the sender once", async () => {
    const lead = await user();
    const a = await user();
    const b = await user();
    const { teamId } = await teamWith(lead);
    await inviteToTeam(lead.id, teamId, a.id);
    await inviteToTeam(lead.id, teamId, b.id);
    await prisma.teamInvite.updateMany({ where: { userId: a.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await drain(); // deliver the invite notifications first

    expect(await expireInvites()).toEqual({ expired: 1 });
    expect(await expireInvites()).toEqual({ expired: 0 });
    await drain();
    const notes = await prisma.notification.findMany({ where: { userId: lead.id, type: "INVITE_EXPIRED" } });
    expect(notes).toHaveLength(1);
  });
});

describe("lead transfer and member removal", () => {
  it("transfers the lead: exactly one LEAD afterwards, audited and notified", async () => {
    const lead = await user();
    const m = await user();
    const { teamId } = await teamWith(lead);
    await join(lead, teamId, m);

    expect(await transferLead(m.id, teamId, lead.id)).toMatchObject({ ok: false, error: expect.stringMatching(/^Only the team lead/) });
    expect(await transferLead(lead.id, teamId, m.id)).toEqual({ ok: true });
    const roles = await prisma.teamMember.findMany({ where: { teamId }, select: { userId: true, role: true } });
    expect(roles.filter((r) => r.role === "LEAD")).toEqual([{ userId: m.id, role: "LEAD" }]);
    expect(await prisma.auditLog.count({ where: { action: "team.lead_transferred", entityId: teamId } })).toBe(1);
    await drain();
    expect(await prisma.notification.count({ where: { userId: m.id, type: "TEAM_LEAD_CHANGED" } })).toBe(1);
  });

  it("only the lead removes members, never themselves; the removed person is notified", async () => {
    const lead = await user();
    const m = await user();
    const { teamId } = await teamWith(lead);
    await join(lead, teamId, m);
    expect((await removeMember(m.id, teamId, lead.id)).ok).toBe(false);
    expect((await removeMember(lead.id, teamId, lead.id)).ok).toBe(false);
    expect(await removeMember(lead.id, teamId, m.id)).toEqual({ ok: true });
    expect(await prisma.teamMember.count({ where: { teamId } })).toBe(1);
    await drain();
    expect(await prisma.notification.count({ where: { userId: m.id, type: "TEAM_MEMBER_REMOVED" } })).toBe(1);
    // They can join another team in the same hackathon afterwards.
    const h = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { hackathonId: true } });
    expect((await createTeam(m.id, h.hackathonId, { name: "Mine", lookingFor: [] })).ok).toBe(true);
  });

  it("leaving as lead promotes the earliest member and tells them", async () => {
    const lead = await user();
    const m = await user();
    const { teamId } = await teamWith(lead);
    await join(lead, teamId, m);
    expect(await leaveTeam(lead.id, teamId)).toEqual({ ok: true });
    expect((await prisma.teamMember.findFirstOrThrow({ where: { teamId } })).role).toBe("LEAD");
    await drain();
    expect(await prisma.notification.count({ where: { userId: m.id, type: { in: ["TEAM_LEAD_CHANGED", "TEAM_MEMBER_LEFT"] } } })).toBe(2);
  });
});

describe("database-enforced invariants", () => {
  it("rejects a second LEAD in a team even from code that skips the rules", async () => {
    const lead = await user();
    const m = await user();
    const { teamId } = await teamWith(lead);
    await join(lead, teamId, m);
    await expect(prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: m.id } }, data: { role: "LEAD" } })).rejects.toThrow();
  });

  it("rejects a second PENDING invite/request for the same person and team", async () => {
    const lead = await user();
    const target = await user();
    const { teamId, hackathon } = await teamWith(lead);
    await inviteToTeam(lead.id, teamId, target.id);
    await expect(
      prisma.teamInvite.create({ data: { teamId, hackathonId: hackathon.id, userId: target.id, kind: "REQUEST", createdById: target.id } }),
    ).rejects.toThrow();
  });

  it("rejects out-of-range scores and inverted hackathon windows", async () => {
    const u = await user();
    const skill = await prisma.skill.findFirstOrThrow();
    await expect(prisma.skillScore.create({ data: { userId: u.id, skillId: skill.id, score: 150 } })).rejects.toThrow();
    await expect(
      prisma.hackathon.create({ data: { slug: "bad", name: "bad", startsAt: new Date(2030, 1, 2), endsAt: new Date(2030, 1, 1) } }),
    ).rejects.toThrow();
    await expect(
      prisma.hackathon.create({ data: { slug: "bad2", name: "bad2", startsAt: new Date(), endsAt: new Date(), teamSizeMin: 5, teamSizeMax: 2 } }),
    ).rejects.toThrow();
  });
});

describe("concurrency", () => {
  it("two simultaneous invites for the same person: exactly one succeeds", async () => {
    const lead = await user();
    const target = await user();
    const { teamId } = await teamWith(lead);
    const results = await Promise.all([inviteToTeam(lead.id, teamId, target.id), inviteToTeam(lead.id, teamId, target.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.teamInvite.count({ where: { teamId, userId: target.id } })).toBe(1);
  });

  it("racing accepts for the last seat: one joins, the other is told the team is full", async () => {
    const lead = await user();
    const a = await user();
    const b = await user();
    const { teamId } = await teamWith(lead, { teamSizeMax: 2 });
    await requestToJoin(a.id, teamId);
    await requestToJoin(b.id, teamId);
    const reqs = await prisma.teamInvite.findMany({ where: { teamId, kind: "REQUEST" } });
    const results = await Promise.all(reqs.map((r) => acceptInvite(lead.id, r.id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: "This team is full." });
    expect(await prisma.teamMember.count({ where: { teamId } })).toBe(2);
  });

  it("a user accepting invites from two teams in one hackathon at once ends up in one team", async () => {
    const lead1 = await user();
    const lead2 = await user();
    const target = await user();
    const h = await makeHackathon();
    const t1 = await createTeam(lead1.id, h.id, { name: "One", lookingFor: [] });
    const t2 = await createTeam(lead2.id, h.id, { name: "Two", lookingFor: [] });
    if (!t1.ok || !t2.ok) throw new Error("setup");
    await inviteToTeam(lead1.id, t1.teamId, target.id);
    await inviteToTeam(lead2.id, t2.teamId, target.id);
    const invites = await prisma.teamInvite.findMany({ where: { userId: target.id } });
    const results = await Promise.all(invites.map((i) => acceptInvite(target.id, i.id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.teamMember.count({ where: { userId: target.id } })).toBe(1);
  });
});
