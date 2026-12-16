import { describe, expect, it } from "vitest";

import { can, type Action, type Actor, type Resources } from "@/lib/policy";

const actor = (id: string, over: Partial<Actor> = {}): Actor => ({ id, role: "USER", onboarded: true, ...over });
const WHO = {
  lead: actor("lead"),
  member: actor("member"),
  invitee: actor("invitee"),
  stranger: actor("stranger"),
  admin: actor("admin", { role: "ADMIN" }),
  newcomer: actor("newcomer", { onboarded: false }),
};
type Who = keyof typeof WHO;

const team = { leadId: "lead", memberIds: ["lead", "member"] };
const invite = { kind: "INVITE" as const, userId: "invitee", createdById: "lead", teamLeadId: "lead" };
const request = { kind: "REQUEST" as const, userId: "invitee", createdById: "invitee", teamLeadId: "lead" };
const feedback = { targetId: "member", raterTeamId: "t1", targetTeamId: "t1", window: "open" as const };
const everyone = Object.keys(WHO) as Who[];
const but = (...no: Who[]) => everyone.filter((w) => !no.includes(w));

type Row = { [A in Action]: [action: A, resource: Resources[A], allowed: Who[], note?: string] }[Action];
const MATRIX: Row[] = [
  ["admin.access", undefined, ["admin"]],
  ["feedback.viewRaters", undefined, ["admin"]],
  ["profile.editOwn", { ownerId: "member" }, ["member"]],
  ["developer.view", undefined, but("newcomer")],
  ["team.create", undefined, but("newcomer")],
  ["hackathon.view", { visibility: "PUBLISHED" }, everyone, "published"],
  ["hackathon.view", { visibility: "PENDING" }, ["admin"], "pending"],
  ["hackathon.view", { visibility: "HIDDEN" }, ["admin"], "hidden"],
  ["team.viewRecommendations", team, ["lead", "member"]],
  ["team.manage", team, ["lead"]],
  ["team.manage", { leadId: null, memberIds: [] }, [], "team without a lead"],
  ["team.leave", team, ["lead", "member"]],
  ["invite.answer", invite, ["invitee"], "invite"],
  ["invite.answer", request, ["lead"], "join request"],
  ["invite.cancel", invite, ["lead"], "invite"],
  ["invite.cancel", request, ["invitee"], "join request"],
  ["feedback.give", feedback, but("member"), "same team, open window"],
  ["feedback.give", { ...feedback, window: "not-open" }, [], "before the end"],
  ["feedback.give", { ...feedback, window: "closed" }, [], "after the window"],
  ["feedback.give", { ...feedback, targetTeamId: "t2" }, [], "different teams"],
  ["feedback.give", { ...feedback, raterTeamId: null, targetTeamId: null }, [], "neither has a team"],
];

describe("authorisation matrix", () => {
  for (const [action, resource, allowed, note] of MATRIX) {
    it(`${action}${note ? ` (${note})` : ""}: ${allowed.join(", ") || "nobody"}`, () => {
      const got = everyone.filter((w) => can(WHO[w], action, resource as never).ok);
      expect(got).toEqual(everyone.filter((w) => allowed.includes(w)));
    });
  }

  it("refuses everything when signed out or suspended, admins included", () => {
    for (const [action, resource] of MATRIX) {
      expect(can(null, action, resource as never).ok).toBe(false);
      for (const w of everyone) expect(can({ ...WHO[w], suspended: true }, action, resource as never).ok).toBe(false);
    }
  });

  it("says why", () => {
    expect(can(WHO.stranger, "team.manage", team)).toEqual({ ok: false, error: "Only the team lead can do that." });
  });
});
