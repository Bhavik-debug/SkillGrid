import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { recommendForTeam } from "@/lib/team-formation";
import { createTeam, inviteToTeam, setLookingForTeam } from "@/lib/teams";
import { createUser, giveScores, makeHackathon, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function scenario() {
  const lead = await createUser({ onboarded: true });
  await giveScores(lead.id, { react: { score: 80, verified: true } }, { availability: "WEEKENDS" });
  const h = await makeHackathon({ teamSizeMax: 4 });
  const team = await createTeam(lead.id, h.id, { name: "Builders", lookingFor: ["react", "postgresql", "docker"] });
  if (!team.ok) throw new Error(team.error);
  return { lead, hackathon: h, teamId: team.teamId };
}

describe("recommendForTeam", () => {
  it("ranks complementary, verified candidates and plans the open seats", async () => {
    const { lead, hackathon, teamId } = await scenario();
    const dba = await createUser({ onboarded: true });
    await giveScores(dba.id, { postgresql: { score: 70, verified: true } }, { availability: "WEEKENDS" });
    const ops = await createUser({ onboarded: true });
    await giveScores(ops.id, { docker: 65 }, { availability: "BOTH" });
    const reactDup = await createUser({ onboarded: true });
    await giveScores(reactDup.id, { react: 95 });
    const irrelevant = await createUser({ onboarded: true });
    await giveScores(irrelevant.id, { rust: 90 });
    await setLookingForTeam(dba.id, hackathon.id, true);

    const r = await recommendForTeam(lead.id, teamId);
    expect(r.requirements.map((q) => q.slug)).toEqual(["react", "postgresql", "docker"]);
    expect(r.ranked[0].userId).toBe(dba.id);
    expect(r.ranked[0].reasons.join(" ")).toMatch(/Actively looking/);
    expect(r.ranked.map((x) => x.userId)).not.toContain(irrelevant.id);
    expect(r.ranked.find((x) => x.userId === reactDup.id)?.breakdown.gain).toBe(0);
    expect(r.plan.picks.map((p) => p.userId).sort()).toEqual([dba.id, ops.id].sort());
    expect(r.plan.coverageAfter).toBe(100);
    expect(r.team.openSlots).toBe(3);
  });

  it("excludes people already in a team for the hackathon, and flags pending invites", async () => {
    const { lead, hackathon, teamId } = await scenario();
    const taken = await createUser({ onboarded: true });
    await giveScores(taken.id, { docker: 90 });
    const other = await createTeam(taken.id, hackathon.id, { name: "Other", lookingFor: [] });
    expect(other.ok).toBe(true);
    const invited = await createUser({ onboarded: true });
    await giveScores(invited.id, { postgresql: 60 });
    await inviteToTeam(lead.id, teamId, invited.id);

    const r = await recommendForTeam(lead.id, teamId);
    expect(r.ranked.map((x) => x.userId)).not.toContain(taken.id);
    expect(r.ranked.find((x) => x.userId === invited.id)?.pending).toBe(true);
    expect(r.plan.picks.map((p) => p.userId)).not.toContain(invited.id);
  });

  it("is members-only (no IDOR by guessing a team id) and 404s unknown teams", async () => {
    const { teamId } = await scenario();
    const stranger = await createUser({ onboarded: true });
    await expect(recommendForTeam(stranger.id, teamId)).rejects.toMatchObject({ status: 403 });
    await expect(recommendForTeam(stranger.id, "nope")).rejects.toMatchObject({ status: 404 });
  });

  it("accepts weighted requirement overrides and drops unknown skills", async () => {
    const { lead, teamId } = await scenario();
    const c = await createUser({ onboarded: true });
    await giveScores(c.id, { python: 70 });
    const r = await recommendForTeam(lead.id, teamId, { override: [{ slug: "python", weight: 3 }, { slug: "not-a-skill" }] });
    expect(r.requirements).toEqual([{ slug: "python", name: expect.any(String), weight: 3 }]);
    expect(r.ranked.map((x) => x.userId)).toEqual([c.id]);
  });
});
