"use client";

import { useActionState } from "react";

import { SecondaryButton, SectionCard } from "@/app/ui/primitives";

import { removeMemberAction, transferLeadAction, type TeamActionState } from "../../teams/actions";
import { Hidden, Status } from "../../teams/TeamForms";

type Member = { userId: string; name: string; role: "LEAD" | "MEMBER" };

function MemberRow({ member, teamId, slug }: { member: Member; teamId: string; slug: string }) {
  const [leadState, makeLead, handingOver] = useActionState<TeamActionState, FormData>(transferLeadAction, null);
  const [removeState, remove, removing] = useActionState<TeamActionState, FormData>(removeMemberAction, null);
  const values = { teamId, userId: member.userId, slug };
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm text-ink">{member.name}</span>
      <div className="flex flex-wrap items-center gap-2">
        <form action={makeLead}>
          <Hidden values={values} />
          <SecondaryButton type="submit" disabled={handingOver || removing} className="px-3 py-1.5 text-xs">
            {handingOver ? "Handing over…" : "Make lead"}
          </SecondaryButton>
        </form>
        <form
          action={remove}
          onSubmit={(e) => {
            // A native confirm would block automation; a second click is the confirmation instead.
            const btn = e.currentTarget.querySelector("button");
            if (btn && btn.dataset.armed !== "1") {
              e.preventDefault();
              btn.dataset.armed = "1";
              btn.textContent = "Confirm remove";
            }
          }}
        >
          <Hidden values={values} />
          <SecondaryButton type="submit" disabled={removing || handingOver} className="px-3 py-1.5 text-xs text-danger">
            {removing ? "Removing…" : "Remove"}
          </SecondaryButton>
        </form>
      </div>
      <Status state={leadState ?? removeState} />
    </li>
  );
}

/** Lead-only: hand over the lead or remove a member. Changes notify the people affected. */
export function MemberControls({ teamId, slug, members, viewerId }: { teamId: string; slug: string; members: Member[]; viewerId: string }) {
  const others = members.filter((m) => m.userId !== viewerId);
  if (others.length === 0) return null;
  return (
    <SectionCard title="Manage members">
      <ul className="-my-3 divide-y divide-border">
        {others.map((m) => (
          <MemberRow key={m.userId} member={m} teamId={teamId} slug={slug} />
        ))}
      </ul>
    </SectionCard>
  );
}
