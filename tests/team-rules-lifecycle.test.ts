import { describe, expect, it } from "vitest";

import { INVITE_TTL_DAYS, canRemoveMember, canTransferLead, inviteExpiry, isInviteExpired } from "@/lib/team-rules";

const now = new Date("2030-01-01T00:00:00Z");
const DAY = 86_400_000;
const base = { now, endsAt: new Date(now.getTime() + DAY), actorIsLead: true, targetIsMember: true, targetIsSelf: false };

describe("invite expiry", () => {
  it("expires after the TTL, but never after the hackathon ends", () => {
    const far = new Date(now.getTime() + 30 * DAY);
    expect(inviteExpiry(now, far).getTime()).toBe(now.getTime() + INVITE_TTL_DAYS * DAY);
    const soon = new Date(now.getTime() + DAY);
    expect(inviteExpiry(now, soon)).toEqual(soon);
  });
  it("treats the expiry instant as expired and null as never", () => {
    expect(isInviteExpired(now, now)).toBe(true);
    expect(isInviteExpired(now, new Date(now.getTime() + 1))).toBe(false);
    expect(isInviteExpired(now, null)).toBe(false);
  });
});

describe("lead transfer and removal", () => {
  it("allows the lead to act on another member", () => {
    expect(canTransferLead(base)).toEqual({ ok: true });
    expect(canRemoveMember(base)).toEqual({ ok: true });
  });
  it("checks ended, permission, self and membership in that order", () => {
    expect(canTransferLead({ ...base, endsAt: now, actorIsLead: false })).toEqual({ ok: false, error: "This hackathon has ended." });
    expect(canTransferLead({ ...base, actorIsLead: false })).toMatchObject({ ok: false, error: expect.stringMatching(/^Only the team lead/) });
    expect(canRemoveMember({ ...base, targetIsSelf: true })).toMatchObject({ ok: false, error: expect.stringMatching(/Leave team/) });
    expect(canRemoveMember({ ...base, targetIsMember: false })).toMatchObject({ ok: false, error: "That person isn't in this team." });
  });
});
