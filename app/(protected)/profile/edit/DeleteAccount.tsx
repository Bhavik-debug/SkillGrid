"use client";

import { useActionState, useState } from "react";

import { SecondaryButton } from "@/app/ui/primitives";
import { DELETE_CONFIRMATION } from "@/lib/account-confirmation";

import { deleteAccountAction, type ProfileActionState } from "../actions";

export function DeleteAccount() {
  const [state, remove, deleting] = useActionState<ProfileActionState, FormData>(deleteAccountAction, null);
  const [typed, setTyped] = useState("");
  const confirmed = typed.trim().toLowerCase() === DELETE_CONFIRMATION;

  return (
    <details className="rounded-theme-md border border-danger/40 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-danger">Delete your account</summary>
      <form action={remove} className="mt-4 flex flex-col gap-3">
        <div className="text-sm text-ink-muted">
          <p>This can&apos;t be undone. Right away:</p>
          <ul className="mt-1 list-disc pl-5">
            <li>your profile, skills, resumes, GitHub evidence, scores and notifications are deleted;</li>
            <li>you leave every team. A team you lead passes to its longest-standing member, and a team with only you in it is deleted;</li>
            <li>ratings you gave still count for your teammates, with no link to you.</li>
          </ul>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          Type &ldquo;{DELETE_CONFIRMATION}&rdquo; to confirm
          <input
            name="confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            className="w-full max-w-sm rounded-theme-md border border-border-strong bg-surface px-3 py-2 text-sm font-normal text-ink"
          />
        </label>
        <SecondaryButton type="submit" disabled={!confirmed || deleting} className="w-fit text-danger">
          {deleting ? "Deleting…" : "Delete my account for good"}
        </SecondaryButton>
        {state && !state.ok && (
          <p role="alert" className="text-sm text-danger">
            {state.message}
          </p>
        )}
      </form>
    </details>
  );
}
