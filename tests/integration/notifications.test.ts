import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { drain } from "@/lib/jobs/worker";
import { deliverNotification, listNotifications, markRead, notify, setPreferences, unreadCount } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { createTeam, inviteToTeam } from "@/lib/teams";
import { createUser, makeHackathon, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("notification outbox", () => {
  it("an invite queues a job in the same transaction; the worker delivers it", async () => {
    const lead = await createUser({ onboarded: true });
    const target = await createUser({ onboarded: true });
    const h = await makeHackathon();
    const team = await createTeam(lead.id, h.id, { name: "Alpha", lookingFor: [] });
    if (!team.ok) throw new Error(team.error);

    expect(await inviteToTeam(lead.id, team.teamId, target.id)).toEqual({ ok: true });
    // Nothing is visible until the worker runs: delivery is asynchronous.
    expect(await unreadCount(target.id)).toBe(0);
    expect(await prisma.job.count({ where: { type: "notification.send", status: "PENDING" } })).toBe(1);

    await drain();
    const { items } = await listNotifications(target.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "TEAM_INVITE", link: "/invites" });
    expect(items[0].title).toContain("Alpha");
  });

  it("a rule failure rolls back: no invite, no notification job", async () => {
    const lead = await createUser({ onboarded: true });
    const h = await makeHackathon();
    const team = await createTeam(lead.id, h.id, { name: "Solo", lookingFor: [] });
    if (!team.ok) throw new Error(team.error);
    const res = await inviteToTeam(lead.id, team.teamId, lead.id);
    expect(res.ok).toBe(false);
    expect(await prisma.job.count({ where: { type: "notification.send" } })).toBe(0);
  });

  it("delivery is idempotent per dedupe key (a retried job can't duplicate)", async () => {
    const u = await createUser({ onboarded: true });
    const payload = { userId: u.id, type: "HACKATHON_REMINDER" as const, title: "t", body: "b", dedupeKey: "once" };
    expect(await deliverNotification(payload)).toBe("delivered");
    expect(await deliverNotification(payload)).toBe("duplicate");
    expect(await prisma.notification.count({ where: { userId: u.id } })).toBe(1);
  });

  it("honours preferences: muted in-app types create nothing; email opt-in queues an email job", async () => {
    const u = await createUser({ onboarded: true });
    await setPreferences(u.id, [
      { type: "HACKATHON_REMINDER", inApp: false, email: false },
      { type: "TEAM_MEMBER_LEFT", inApp: true, email: true },
    ]);
    expect(await deliverNotification({ userId: u.id, type: "HACKATHON_REMINDER", title: "t", body: "b" })).toBe("muted");
    expect(await deliverNotification({ userId: u.id, type: "TEAM_MEMBER_LEFT", title: "t", body: "b", dedupeKey: "x" })).toBe("delivered");
    expect(await prisma.job.count({ where: { type: "email.send" } })).toBe(1);
    // With no email provider configured the email job succeeds as "skipped" rather than failing forever.
    expect(await drain()).toMatchObject({ succeeded: 1, dead: 0 });
  });

  it("rejects payloads with off-site links before they reach the queue", async () => {
    const u = await createUser();
    await expect(notify(prisma, { userId: u.id, type: "TEAM_INVITE", title: "t", body: "b", link: "https://evil.test" })).rejects.toThrow();
  });
});

describe("reading notifications", () => {
  it("paginates newest-first with a cursor, and bulk marks read only the caller's rows", async () => {
    const me = await createUser();
    const other = await createUser();
    for (let i = 0; i < 5; i++) {
      await prisma.notification.create({ data: { userId: me.id, type: "TEAM_INVITE", title: `n${i}`, body: "", createdAt: new Date(Date.now() - i * 1000) } });
    }
    const theirs = await prisma.notification.create({ data: { userId: other.id, type: "TEAM_INVITE", title: "theirs", body: "" } });

    const p1 = await listNotifications(me.id, { limit: 2 });
    const p2 = await listNotifications(me.id, { limit: 2, cursor: p1.nextCursor });
    const p3 = await listNotifications(me.id, { limit: 2, cursor: p2.nextCursor });
    expect([...p1.items, ...p2.items, ...p3.items].map((n) => n.title)).toEqual(["n0", "n1", "n2", "n3", "n4"]);
    expect(p3.nextCursor).toBeNull();

    // IDOR: someone else's id in the list is silently ignored.
    expect(await markRead(me.id, [p1.items[0].id, theirs.id])).toBe(1);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: theirs.id } })).readAt).toBeNull();
    expect(await unreadCount(me.id)).toBe(4);
    expect(await markRead(me.id, "all")).toBe(4);
    expect((await listNotifications(me.id, { unreadOnly: true })).items).toEqual([]);
  });
});
