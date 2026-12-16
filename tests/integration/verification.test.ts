import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { POST as createTeamRoute } from "@/app/api/v1/teams/route";
import { PATCH as patchProfile } from "@/app/api/v1/me/profile/route";
import { deleteAccount } from "@/lib/account";
import { connectGithub, disconnectGithub, syncGithub } from "@/lib/github";
import { drain } from "@/lib/jobs/worker";
import { submitFeedback } from "@/lib/peer-feedback";
import { prisma } from "@/lib/prisma";
import { getPublicProfile } from "@/lib/profiles";
import { listResumes, uploadResume } from "@/lib/resumes";
import { explainUserScores, queueOutdatedScores } from "@/lib/skill-score";
import { storeFor } from "@/lib/storage";
import { acceptInvite, createTeam, inviteToTeam } from "@/lib/teams";
import { RESUME_PAGES, makePdf } from "../helpers/pdf";
import { createUser, makeHackathon, resetDb, signInAs } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const ORIGIN = "http://localhost:3000";
const DAY = 86_400_000;
async function send(handler: (req: NextRequest, ctx: { params: Promise<Record<string, never>> }) => Promise<Response>, method: string, body: unknown) {
  const res = await handler(new NextRequest(`${ORIGIN}/api/v1/x`, { method, headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) });
  return { status: res.status, body: await res.json() };
}
async function withResume(lines: string[]) {
  const u = await createUser({ onboarded: true });
  await uploadResume(u.id, new File([new Uint8Array(makePdf([lines, RESUME_PAGES[1].slice(2)]))], "cv.pdf", { type: "application/pdf" }));
  await drain();
  const [resume] = await listResumes(u.id);
  expect(resume).toMatchObject({ status: "DONE" });
  return { u, resume };
}
const PERSON = ["Jane Doe", "jane.doe@example.org  +91 98765 43210", "Education", "B.E. Computer Engineering, 2027"];

describe("skills implied by a resume (F-01)", () => {
  it("name the skill they follow from, in the public profile and the score explanation", async () => {
    const { u } = await withResume([...PERSON, "Skills: FastAPI, Docker"]);
    const shown = (await getPublicProfile(u.id))!;
    const evidence = Object.fromEntries(shown.skills.map((s) => [s.slug, s.evidence.impliedBy]));
    expect(evidence.python).toBe("FastAPI");
    expect(evidence.fastapi).toBeNull();
    const python = (await explainUserScores(u.id)).skills.find((s) => s.slug === "python")!;
    expect(JSON.stringify(python)).toContain('"impliedBy":"FastAPI"');
  });
});

describe("addresses in a resume (F-02)", () => {
  it("a GitHub link gives no Git; the word Git does", async () => {
    const linked = await withResume([...PERSON, "github.com/janedoe  https://www.github.com/janedoe/react-notes", "Skills: Docker, PostgreSQL"]);
    expect(linked.resume.skills.map((s) => s.slug).sort()).toEqual(["docker", "postgresql", "sql"]); // SQL follows from PostgreSQL
    const named = await withResume([...PERSON, "github.com/janedoe", "Skills: Docker, Git"]);
    expect(named.resume.skills.map((s) => s.slug)).toContain("git");
  });
});

describe("time zones (F-05)", () => {
  it("are saved under their current IANA name", async () => {
    const u = await createUser({ onboarded: true });
    signInAs(u);
    expect((await send(patchProfile as never, "PATCH", { timeZone: "Asia/Calcutta" })).body.data.timeZone).toBe("Asia/Kolkata");
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: u.id } })).timeZone).toBe("Asia/Kolkata");
  });
});

describe("creating a team with too many skills", () => {
  it("keeps five and says why the rest were left out; more than twenty is refused", async () => {
    signInAs(await createUser({ onboarded: true }));
    const h = await makeHackathon();
    const need = (slug: string) => ({ slug, priority: 2 });
    const slugs = ["react", "python", "docker", "figma", "postgresql", "typescript", "no-such-skill"];
    const made = await send(createTeamRoute as never, "POST", { hackathonId: h.id, name: "Many", lookingFor: slugs.map(need) });
    expect(made.status).toBe(201);
    expect(made.body.data.rejected).toHaveLength(2);
    expect(JSON.stringify(made.body.data.rejected)).toMatch(/no-such-skill/);
    expect(await prisma.team.findFirstOrThrow()).toMatchObject({ name: "Many" });
    const skills = await prisma.skill.findMany({ take: 21, select: { slug: true } });
    expect((await send(createTeamRoute as never, "POST", { hackathonId: h.id, name: "Over", lookingFor: skills.map((s) => need(s.slug)) })).status).toBe(422);
  });
});

describe("feedback rules", () => {
  it("can be edited inside the window, not after; one rater gives part of the points, two give all and verify", async () => {
    const [a, b, c] = [await createUser({ onboarded: true }), await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const h = await makeHackathon({ startsInDays: -3, endsInDays: -1 });
    const team = await prisma.team.create({ data: { hackathonId: h.id, name: "T", createdById: a.id } });
    for (const u of [a, b, c]) await prisma.teamMember.create({ data: { teamId: team.id, userId: u.id, hackathonId: h.id } });
    const react = await prisma.skill.findUniqueOrThrow({ where: { slug: "react" } });
    await prisma.userSkill.create({ data: { userId: c.id, skillId: react.id, level: "ADVANCED" } });
    const rate = (from: { id: string }, rating: number) => submitFeedback({ id: from.id, role: "USER", onboarded: true }, { id: h.id }, { toUserId: c.id, ratings: [{ slug: "react", rating }] });
    const score = async () => prisma.skillScore.findFirstOrThrow({ where: { userId: c.id, skillId: react.id } });

    await rate(a, 1);
    const low = (await score()).score;
    await rate(a, 5);
    const one = await score();
    expect(one.score).toBeGreaterThan(low);
    expect(one.verified).toBe(false);
    expect(await prisma.peerFeedback.count()).toBe(1);
    await rate(b, 5);
    const two = await score();
    expect(two.verified).toBe(true);
    expect(two.score).toBe(10 + 25); // their own claim, and the full peer share
    expect(one.score).toBeLessThan(two.score);
    expect((await prisma.scoreHistory.findMany({ where: { userId: c.id } })).map((r) => r.reason)).toContain("PEER_FEEDBACK");

    await prisma.hackathon.update({ where: { id: h.id }, data: { endsAt: new Date(Date.now() - 60 * DAY), startsAt: new Date(Date.now() - 62 * DAY) } });
    await expect(rate(a, 2)).rejects.toThrow(/window.*closed/);
    expect((await prisma.peerFeedback.findMany()).map((r) => r.rating)).toEqual([5, 5]);

    // The database itself refuses a second rating for the same person, skill and hackathon.
    const row = await prisma.peerFeedback.findFirstOrThrow({ where: { fromUserId: a.id } });
    await expect(prisma.peerFeedback.create({ data: { ...row, id: "second" } })).rejects.toThrow(/[Uu]nique/);
  });
});

describe("GitHub points", () => {
  it("never pass 45, count recent work for more, and go away on disconnect", async () => {
    const points = async (repos: number, ageDays: number) => {
      const u = await createUser({ onboarded: true });
      await connectGithub(u.id, { id: u.id, login: u.id.slice(-8) });
      await syncGithub(u.id, { attempt: 1, maxAttempts: 5 }, {
        listRepos: async () => ({ etag: null, repos: Array.from({ length: repos }, (_, i) => ({ name: `r${i}`, pushedAt: new Date(Date.now() - ageDays * DAY).toISOString(), topics: ["react"] })) }),
        languages: async () => ({ TypeScript: 500_000 }),
      });
      const s = await prisma.skillScore.findFirstOrThrow({ where: { userId: u.id, skill: { slug: "typescript" } } });
      return { u, score: s.score };
    };
    const busy = await points(30, 1);
    expect(busy.score).toBe(45);
    expect((await points(30, 1500)).score).toBeLessThan(45);
    await disconnectGithub(busy.u.id);
    expect(await prisma.skillScore.count({ where: { userId: busy.u.id } })).toBe(0);
  });
});

describe("who accepted an invite", () => {
  it("is in the audit log", async () => {
    const [lead, joiner] = [await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const made = await createTeam(lead.id, (await makeHackathon()).id, { name: "Crew", lookingFor: [] });
    if (!made.ok) throw new Error(made.error);
    await inviteToTeam(lead.id, made.teamId, joiner.id);
    await acceptInvite(joiner.id, (await prisma.teamInvite.findFirstOrThrow()).id);
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "invite.accepted" } })).toMatchObject({ actorId: joiner.id });
  });
});

describe("account deletion", () => {
  it("ends sessions, removes resume files from storage and records it without the person's name", async () => {
    const { u, resume } = await withResume([...PERSON, "Skills: React, Docker"]);
    await prisma.session.create({ data: { sessionToken: "s1", userId: u.id, expires: new Date(Date.now() + DAY) } });
    const { storageKey } = await prisma.resume.findUniqueOrThrow({ where: { id: resume.id } });
    expect((await storeFor(storageKey).get(storageKey)).length).toBeGreaterThan(0);
    await deleteAccount(u.id);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.resume.count()).toBe(0);
    await expect(storeFor(storageKey).get(storageKey)).rejects.toThrow();
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "user.deleted" } });
    expect(entry).toMatchObject({ actorId: null, entityId: u.id });
    expect(JSON.stringify(entry)).not.toContain(u.email);
  });
});

describe("migration 20261217120000", () => {
  const FILE = "prisma/migrations/20261217120000_time_zone_names_and_git_evidence/migration.sql";
  const migrate = () => execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "execute", "--file", FILE, "--schema", "prisma/schema.prisma"], { env: process.env, stdio: "pipe" });

  it("renames old time zones, drops Git found only in a link, keeps the real one, and can run again", async () => {
    expect(readFileSync(FILE, "utf8")).not.toMatch(/DROP (TABLE|COLUMN) "|ALTER TABLE/);
    const people = [];
    for (const [snippet, confidence, timeZone] of [["github.com/janedoe", 0.7, "Asia/Calcutta"], ["Used Git and GitHub daily", 0.7, "Europe/Paris"], ["Skills: GitHub, Docker", 0.9, null]] as const) {
      const u = await createUser({ onboarded: true });
      const payload = { extractedSkills: ["docker", "git"], skillEvidence: [{ slug: "docker", snippet: "Docker", confidence: 0.9 }, { slug: "git", snippet, confidence }] };
      const e = await prisma.evidenceRecord.create({ data: { userId: u.id, source: "RESUME", payload } });
      await prisma.resume.create({ data: { userId: u.id, filename: "cv.pdf", storageKey: `local:${u.id}`, sizeBytes: 1, status: "DONE", evidenceId: e.id, skillsFound: 2 } });
      await prisma.profile.update({ where: { userId: u.id }, data: { timeZone, scoringVersion: 99 } });
      people.push({ u, e });
    }
    migrate();
    migrate();
    const after = await Promise.all(people.map(async ({ u, e }) => {
      const [p, r, x] = [await prisma.profile.findUniqueOrThrow({ where: { userId: u.id } }), await prisma.resume.findFirstOrThrow({ where: { userId: u.id } }), await prisma.evidenceRecord.findUniqueOrThrow({ where: { id: e.id } })];
      return { zone: p.timeZone, version: p.scoringVersion, found: r.skillsFound, skills: (x.payload as { extractedSkills: string[] }).extractedSkills };
    }));
    expect(after).toEqual([
      { zone: "Asia/Kolkata", version: 0, found: 1, skills: ["docker"] },
      { zone: "Europe/Paris", version: 99, found: 2, skills: ["docker", "git"] },
      { zone: null, version: 99, found: 2, skills: ["docker", "git"] },
    ]);
    const log = await prisma.auditLog.findMany({ where: { action: "evidence.false_git_removed" } });
    expect(log).toHaveLength(1);
    expect(log[0].metadata).toMatchObject({ userId: people[0].u.id, snippet: "github.com/janedoe" });

    // The scores follow once the worker runs.
    expect(await queueOutdatedScores()).toBe(1);
    await drain();
    expect((await explainUserScores(people[0].u.id)).skills.map((s) => s.slug)).toEqual(["docker"]);
  }, 60_000);
});
