import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { submitFeedbackAction } from "@/app/(protected)/hackathons/[slug]/feedback/actions";
import { cancelInviteAction, inviteToTeamAction, respondToInviteAction } from "@/app/(protected)/invites/actions";
import { markReadAction } from "@/app/(protected)/notifications/actions";
import { saveProfileAction } from "@/app/(protected)/profile/actions";
import { deleteResumeAction, retryResumeAction, selectResumeAction } from "@/app/(protected)/profile/resume/actions";
import { leaveTeamAction, removeMemberAction, setTeamListingAction, transferLeadAction } from "@/app/(protected)/teams/actions";
import { moderateCommentAction } from "@/app/admin/feedback/actions";
import { createHackathonAction, publishAllPendingAction, setVisibilityAction, updateHackathonAction } from "@/app/admin/hackathons/actions";
import { retryJobAction } from "@/app/admin/operations/actions";
import { approveAction, mergeAction, rejectAction } from "@/app/admin/skill-requests/actions";
import { updateUserAction } from "@/app/admin/users/actions";
import { cancelReportAction } from "@/app/skills/actions";
import * as developer from "@/app/api/v1/developers/[id]/route";
import * as feedbackRoute from "@/app/api/v1/feedback/route";
import * as inviteRoute from "@/app/api/v1/invites/[id]/[action]/route";
import * as invitesRoute from "@/app/api/v1/invites/route";
import * as exportRoute from "@/app/api/v1/me/export/route";
import * as myFeedback from "@/app/api/v1/me/feedback/route";
import * as resumeRoute from "@/app/api/v1/me/resumes/[id]/route";
import * as resumesRoute from "@/app/api/v1/me/resumes/route";
import * as scoreRoute from "@/app/api/v1/me/score/route";
import * as myRequests from "@/app/api/v1/me/skill-requests/route";
import * as readRoute from "@/app/api/v1/notifications/read/route";
import * as notificationsRoute from "@/app/api/v1/notifications/route";
import * as teamInvites from "@/app/api/v1/teams/[id]/invites/route";
import * as leadRoute from "@/app/api/v1/teams/[id]/lead/route";
import * as leaveRoute from "@/app/api/v1/teams/[id]/leave/route";
import * as memberRoute from "@/app/api/v1/teams/[id]/members/[userId]/route";
import * as recommendations from "@/app/api/v1/teams/[id]/recommendations/route";
import * as teamsRoute from "@/app/api/v1/teams/route";
import { drain } from "@/lib/jobs/worker";
import { deliverNotification } from "@/lib/notifications";
import { submitFeedback } from "@/lib/peer-feedback";
import { prisma } from "@/lib/prisma";
import { uploadResume } from "@/lib/resumes";
import { reportSkill } from "@/lib/skill-requests";
import { createTeam, inviteToTeam } from "@/lib/teams";
import { RESUME_PAGES, makePdf } from "../helpers/pdf";
import { createUser, giveScores, makeHackathon, resetDb, signInAs } from "./helpers";

// Person A owns one of everything. B is an ordinary signed-in member who knows every id.

const ORIGIN = "http://localhost:3000";
type Handler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
async function call<P>(handler: Handler<P>, method: string, params: P, body?: unknown) {
  const res = await handler(
    new NextRequest(`${ORIGIN}/api/v1/x`, { method, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, text: await res.text() };
}
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

async function world() {
  const [a, mate, guest, b] = [await createUser({ onboarded: true }), await createUser({ onboarded: true }), await createUser({ onboarded: true }), await createUser({ onboarded: true })];
  const open = await makeHackathon();
  const past = await makeHackathon({ startsInDays: -3, endsInDays: -1 });
  const made = await createTeam(a.id, open.id, { name: "Private Crew", lookingFor: [], listed: false });
  if (!made.ok) throw new Error(made.error);
  const teamId = made.teamId;
  await prisma.teamMember.create({ data: { teamId, userId: mate.id, hackathonId: open.id } });
  await inviteToTeam(a.id, teamId, guest.id);
  const invite = await prisma.teamInvite.findFirstOrThrow();

  const pastTeam = await prisma.team.create({ data: { hackathonId: past.id, name: "Past Crew", createdById: a.id } });
  for (const u of [a, mate]) await prisma.teamMember.create({ data: { teamId: pastTeam.id, userId: u.id, hackathonId: past.id } });
  await giveScores(a.id, { react: 10 });
  await submitFeedback({ id: mate.id, role: "USER", onboarded: true }, { id: past.id }, { toUserId: a.id, ratings: [{ slug: "react", rating: 2 }], comment: "SECRET-COMMENT" });
  const { id: resumeId } = await uploadResume(a.id, new File([new Uint8Array(makePdf(RESUME_PAGES))], "SECRET-CV.pdf", { type: "application/pdf" }));
  await reportSkill(a.id, { rawName: "Secretlang", level: "BEGINNER" });
  const request = await prisma.skillRequest.findFirstOrThrow();
  await drain();
  await prisma.notification.deleteMany();
  await deliverNotification({ userId: a.id, type: "TEAM_INVITE", title: "SECRET-NOTE", body: "b" });
  const note = await prisma.notification.findFirstOrThrow({ where: { userId: a.id } });
  const comment = await prisma.feedbackComment.findFirstOrThrow();
  const job = await prisma.job.create({ data: { type: "scores.policy", status: "DEAD" } });
  return { a, mate, guest, b, open, past, teamId, invite, resumeId, request, note, comment, job };
}
/** Everything A, the team and the admin area own. B's attempts must leave it untouched. */
const TABLES = ["users", "profiles", "teams", "team_members", "team_invites", "resumes", "evidence_records", "skill_evidence", "skill_scores", "peer_feedback", "feedback_comments", "skill_requests", "notifications", "hackathons", "jobs", "skills", "audit_logs"];
async function snapshot() {
  const out: Record<string, string[]> = {};
  for (const t of TABLES) out[t] = (await prisma.$queryRawUnsafe<{ r: string }[]>(`SELECT (to_jsonb(x) - 'lastActiveAt' - 'updatedAt')::text AS r FROM "${t}" x ORDER BY 1`)).map((x) => x.r);
  return out;
}

beforeEach(async () => {
  await resetDb();
  signInAs(null);
});
afterAll(() => prisma.$disconnect());

describe("another member, knowing every id", () => {
  it("can't change anything through the API", async () => {
    const w = await world();
    const before = await snapshot();
    signInAs(w.b);
    const team = { id: w.teamId };
    const attempts: [string, Promise<{ status: number }>][] = [
      ["invite", call(teamInvites.POST, "POST", team, { userId: w.b.id })],
      ["lead", call(leadRoute.PUT, "PUT", team, { userId: w.b.id })],
      ["remove", call(memberRoute.DELETE, "DELETE", { ...team, userId: w.mate.id })],
      ["leave", call(leaveRoute.POST, "POST", team)],
      ...(["accept", "decline", "cancel"] as const).map((action) => [action, call(inviteRoute.POST, "POST", { id: w.invite.id, action })] as [string, Promise<{ status: number }>]),
      ["delete resume", call(resumeRoute.DELETE, "DELETE", { id: w.resumeId })],
      ["feedback", call(feedbackRoute.POST, "POST", {}, { hackathon: w.past.slug, toUserId: w.a.id, ratings: [{ slug: "react", rating: 5 }] })],
    ];
    for (const [name, attempt] of attempts) expect([403, 404, 409], name).toContain((await attempt).status);
    // Marking someone else's notification read is accepted and matches nothing.
    expect((await call(readRoute.POST, "POST", {}, { ids: [w.note.id] })).text).toContain("0");
    expect(await snapshot()).toEqual(before);
  });

  it("can't read anything private through the API", async () => {
    const w = await world();
    signInAs(w.b);
    expect((await call(recommendations.GET, "GET", { id: w.teamId })).status).toBeGreaterThanOrEqual(403);
    const reads = {
      teams: teamsRoute.GET, invites: invitesRoute.GET, resumes: resumesRoute.GET, export: exportRoute.GET, feedback: myFeedback.GET,
      score: scoreRoute.GET, requests: myRequests.GET, notifications: notificationsRoute.GET,
    };
    for (const [name, GET] of Object.entries(reads)) {
      const r = await call(GET as Handler<unknown>, "GET", {});
      expect(r.status, name).toBe(200);
      for (const secret of [w.a.id, w.a.email, w.teamId, w.resumeId, "SECRET", "Secretlang", "Private Crew"]) expect(r.text, `${name}: ${secret}`).not.toContain(secret);
    }
    const seen = await call(developer.GET, "GET", { id: w.a.id });
    expect(seen.status).toBe(200);
    for (const secret of [w.a.email, w.mate.id, w.resumeId, "SECRET", "storageKey", "snippet"]) expect(seen.text).not.toContain(secret);
  });

  it("can't change anything through server actions", async () => {
    const w = await world();
    const before = await snapshot();
    signInAs(w.b);
    const refused: [string, Promise<{ ok: boolean } | null>][] = [
      ["invite", inviteToTeamAction(w.teamId, w.b.id)],
      ["accept", respondToInviteAction(w.invite.id, true)],
      ["decline", respondToInviteAction(w.invite.id, false)],
      ["cancel", cancelInviteAction(w.invite.id)],
      ["leave", leaveTeamAction({ ok: false } as never, form({ teamId: w.teamId }))],
      ["listing", setTeamListingAction({ ok: false } as never, form({ teamId: w.teamId, listed: "on" }))],
      ["lead", transferLeadAction({ ok: false } as never, form({ teamId: w.teamId, userId: w.b.id }))],
      ["remove", removeMemberAction({ ok: false } as never, form({ teamId: w.teamId, userId: w.mate.id }))],
      ["resume retry", retryResumeAction(w.resumeId)],
      ["resume select", selectResumeAction(w.resumeId)],
      ["resume delete", deleteResumeAction(w.resumeId)],
      ["feedback", submitFeedbackAction(w.past.slug, { toUserId: w.a.id, ratings: [{ slug: "react", rating: 5 }] })],
    ];
    for (const [name, attempt] of refused) expect(await attempt, name).toMatchObject({ ok: false });
    await cancelReportAction(w.request.id);
    await markReadAction(form({ id: w.note.id }));
    expect(await snapshot()).toEqual(before);
  });

  it("only ever edits their own profile, even when naming someone else's", async () => {
    const w = await world();
    const before = await prisma.profile.findUniqueOrThrow({ where: { userId: w.a.id } });
    signInAs(w.b);
    await saveProfileAction({ bio: "mine", userId: w.a.id, id: w.a.id });
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: w.a.id } })).bio).toBe(before.bio);
  });

  it("can't use any admin action, signed in or not", async () => {
    const w = await world();
    const before = await snapshot();
    const fields = form({
      id: w.open.id, hackathonId: w.open.id, userId: w.b.id, role: "ADMIN", visibility: "HIDDEN", jobId: w.job.id, commentId: w.comment.id, hidden: "true",
      key: w.request.id, name: "Hijack", slug: "hijack", category: "LANGUAGE", reason: "x", target: "react", startsAt: "2031-01-01T10:00", endsAt: "2031-01-02T10:00",
    });
    const actions = { moderateCommentAction, createHackathonAction, updateHackathonAction, setVisibilityAction, publishAllPendingAction, retryJobAction, approveAction, mergeAction, rejectAction, updateUserAction };
    for (const who of [w.b, null]) {
      signInAs(who);
      for (const [name, action] of Object.entries(actions)) {
        const r = await (action as (p: unknown, f: FormData) => Promise<unknown>)(null, fields).catch((e: Error) => {
          expect(e.message, name).toMatch(/^NEXT_(NOT_FOUND|REDIRECT)/);
          return { ok: false };
        });
        expect(JSON.stringify(r), name).not.toContain('"ok":true');
      }
    }
    expect(await snapshot()).toEqual(before);
  });
});
