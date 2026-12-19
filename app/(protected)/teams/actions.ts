"use server";

import { revalidatePath } from "next/cache";

import { kickWorker } from "@/lib/jobs/kick";
import { teamNeeds } from "@/lib/schemas/domain";
import type { SessionUser } from "@/lib/server/authz";
import { userAction } from "@/lib/server/user-action";
import type { RuleResult } from "@/lib/team-rules";
import {
  createTeam,
  leaveTeam,
  removeMember,
  setLookingForTeam,
  setTeamListing,
  transferLead,
  type NeedInput,
  type RejectedNeed,
} from "@/lib/teams";

// Server actions behind the hackathon TeamPanel and the /teams page. The actor is always the
// session user; ids in the form name the hackathon, team or member, and lib/teams.ts checks
// what the actor may do with them.

export type TeamActionState = {
  ok: boolean;
  message: string;
  /** What was typed, so a failed create doesn't empty the form. */
  values?: { name: string; description: string; listed: boolean };
} | null;

const field = (form: FormData, name: string): string => String(form.get(name) ?? "");
// A checkbox posts "on" when ticked and nothing when not.
const checked = (form: FormData, name: string): boolean => form.get(name) === "on";

function revalidate(slug: string) {
  revalidatePath("/hackathons");
  revalidatePath("/teams");
  revalidatePath("/dashboard/teams");
  revalidatePath("/dashboard");
  if (slug) revalidatePath(`/hackathons/${slug}`);
}

type Result = RuleResult & { rejected?: RejectedNeed[] };

async function run(
  name: string,
  form: FormData,
  work: (user: SessionUser) => Promise<Result>,
  done: string,
): Promise<{ ok: boolean; message: string }> {
  const res = await userAction<Result>(name, work, { onboarded: true });
  if (!res.ok) return { ok: false, message: res.error };
  revalidate(field(form, "slug"));
  kickWorker();
  const left = "rejected" in res ? (res.rejected ?? []) : [];
  const note = left.length > 0 ? ` Left out: ${left.map((r) => `${r.text} (${r.reason})`).join(", ")}.` : "";
  return { ok: true, message: done + note };
}

/** The skill picker posts JSON; null means the field was tampered with or malformed. */
function needsFrom(form: FormData): NeedInput[] | null {
  const raw = field(form, "lookingFor");
  if (!raw) return [];
  try {
    const parsed = teamNeeds.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const BAD_NEEDS: RuleResult = { ok: false, error: "Pick the skills you need from the list." };

export async function createTeamAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  const values = { name: field(form, "name"), description: field(form, "description"), listed: checked(form, "listed") };
  const state = await run(
    "team.create",
    form,
    async (user) => {
      const lookingFor = needsFrom(form);
      return lookingFor ? createTeam(user.id, field(form, "hackathonId"), { ...values, lookingFor }) : BAD_NEEDS;
    },
    "Team created.",
  );
  return state.ok ? state : { ...state, values };
}

export async function setLookingForTeamAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  const looking = field(form, "looking") === "true";
  return run(
    "team.looking",
    form,
    (user) => setLookingForTeam(user.id, field(form, "hackathonId"), looking),
    looking ? "You're listed as looking for a team." : "You're no longer listed.",
  );
}

export async function leaveTeamAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  return run("team.leave", form, (user) => leaveTeam(user.id, field(form, "teamId")), "You left the team.");
}

export async function setTeamListingAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  const listed = checked(form, "listed");
  return run(
    "team.listing",
    form,
    async (user) => {
      const lookingFor = needsFrom(form);
      return lookingFor
        ? setTeamListing(user.id, field(form, "teamId"), { listed, description: field(form, "description"), lookingFor })
        : BAD_NEEDS;
    },
    listed ? "Your team is listed in Find a team." : "Your team is no longer listed.",
  );
}

/** The lead hands the lead role to a member. Form fields: teamId, userId, slug. */
export async function transferLeadAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  return run("team.transfer_lead", form, (user) => transferLead(user.id, field(form, "teamId"), field(form, "userId")), "Lead handed over.");
}

/** The lead removes a member. Form fields: teamId, userId, slug. */
export async function removeMemberAction(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  return run("team.remove_member", form, (user) => removeMember(user.id, field(form, "teamId"), field(form, "userId")), "Member removed.");
}
