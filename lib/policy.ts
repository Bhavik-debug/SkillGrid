// Authorisation rules in one table. Server actions, API routes and services
// all ask can(); none of them compares roles or memberships themselves.
//
// Pure: callers load the facts (from the database, inside their transaction
// when it matters) and pass them in. tests/policy.test.ts holds the matrix.

export type Actor = {
  id: string;
  role: "USER" | "ADMIN";
  onboarded: boolean;
  suspended?: boolean;
};

export type TeamFacts = { leadId: string | null; memberIds: readonly string[] };
export type InviteFacts = { kind: "INVITE" | "REQUEST"; userId: string; createdById: string; teamLeadId: string | null };
export type FeedbackFacts = {
  targetId: string;
  raterTeamId: string | null;
  targetTeamId: string | null;
  window: "not-open" | "open" | "closed";
};

/** What each action needs to know about the thing being acted on. */
export type Resources = {
  "admin.access": undefined;
  "profile.editOwn": { ownerId: string };
  "developer.view": undefined;
  "hackathon.view": { visibility: "PUBLISHED" | "PENDING" | "HIDDEN" };
  "team.create": undefined;
  "team.viewRecommendations": TeamFacts;
  "team.manage": TeamFacts;
  "team.leave": TeamFacts;
  "invite.answer": InviteFacts;
  "invite.cancel": InviteFacts;
  "feedback.give": FeedbackFacts;
  "feedback.viewRaters": undefined;
};

export type Action = keyof Resources;

const RULES: { [A in Action]: (actor: Actor, r: Resources[A]) => string | null } = {
  "admin.access": (a) => (a.role === "ADMIN" ? null : "You don't have permission to do that."),
  "feedback.viewRaters": (a) => (a.role === "ADMIN" ? null : "Only admins can see who gave feedback."),
  "profile.editOwn": (a, r) => (a.id === r.ownerId ? null : "You can only change your own profile."),
  "developer.view": (a) => onboarded(a),
  "hackathon.view": (a, r) => (r.visibility === "PUBLISHED" || a.role === "ADMIN" ? null : "That hackathon doesn't exist."),
  "team.create": (a) => onboarded(a),
  "team.viewRecommendations": (a, r) => (r.memberIds.includes(a.id) ? null : "Only team members can see recommendations."),
  "team.manage": (a, r) => (r.leadId === a.id ? null : "Only the team lead can do that."),
  "team.leave": (a, r) => (r.memberIds.includes(a.id) ? null : "You're not on this team."),
  // An invite is answered by the person invited, a request by the team lead.
  "invite.answer": (a, r) =>
    a.id === (r.kind === "INVITE" ? r.userId : r.teamLeadId) ? null : "You can't respond to this invite.",
  "invite.cancel": (a, r) =>
    a.id === (r.kind === "INVITE" ? r.teamLeadId : r.userId) || a.id === r.createdById ? null : "You can't cancel this invite.",
  "feedback.give": (a, r) => {
    if (a.id === r.targetId) return "You can't rate yourself.";
    if (r.window === "not-open") return "Feedback opens when the hackathon ends.";
    if (r.window === "closed") return "The feedback window for this hackathon has closed.";
    if (!r.raterTeamId || r.raterTeamId !== r.targetTeamId) return "You can only rate your own teammates.";
    return null;
  },
};

function onboarded(a: Actor): string | null {
  return a.onboarded ? null : "Finish setting up your profile first.";
}

export type Decision = { ok: true } | { ok: false; error: string };

/** `can(actor, "team.manage", team)` -> { ok: true } or the reason it was refused. */
export function can<A extends Action>(actor: Actor | null, action: A, resource: Resources[A]): Decision {
  if (!actor) return { ok: false, error: "Sign in to continue." };
  if (actor.suspended) return { ok: false, error: "This account is suspended." };
  const refusal = RULES[action](actor, resource);
  return refusal === null ? { ok: true } : { ok: false, error: refusal };
}
