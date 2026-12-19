"use client";

import { useActionState } from "react";

import { PrimaryButton } from "@/app/ui/primitives";

import { createHackathonAction, updateHackathonAction, type HackathonFormState } from "./actions";

const inputClass =
  "rounded-theme-sm border border-border-strong bg-surface px-2.5 py-1.5 text-sm text-ink focus:border-trust focus:outline-none focus:ring-2 focus:ring-trust/25";

/** Dates as the datetime-local inputs want them, already in IST. */
export type EditableHackathon = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  teamSizeMin: number;
  teamSizeMax: number;
  location: string;
  url: string;
};

/** Adds a hackathon, or edits `hackathon` when given. */
export function HackathonForm({ hackathon }: { hackathon?: EditableHackathon }) {
  const [state, action, pending] = useActionState<HackathonFormState, FormData>(
    hackathon ? updateHackathonAction : createHackathonAction,
    {},
  );
  const h = hackathon;

  return (
    <form action={action} className="flex flex-col gap-3 rounded-theme-lg border border-border bg-surface p-5">
      {h && <input type="hidden" name="id" value={h.id} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
          Name
          <input name="name" defaultValue={h?.name} className={inputClass} required minLength={3} maxLength={80} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium sm:col-span-2">
          {h ? "New slug (optional; changing it breaks old links)" : "Slug (optional, taken from the name)"}
          <input name="slug" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Starts (IST)
          <input type="datetime-local" name="startsAt" defaultValue={h?.startsAt} className={inputClass} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Ends (IST)
          <input type="datetime-local" name="endsAt" defaultValue={h?.endsAt} className={inputClass} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Smallest team
          <input type="number" name="teamSizeMin" defaultValue={h?.teamSizeMin ?? 2} min={1} max={8} className={inputClass} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Largest team
          <input type="number" name="teamSizeMax" defaultValue={h?.teamSizeMax ?? 4} min={1} max={8} className={inputClass} required />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Location (optional)
          <input name="location" defaultValue={h?.location} maxLength={120} placeholder="Online, or a city" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Official page (optional)
          <input type="url" name="url" defaultValue={h?.url} maxLength={300} placeholder="https://" className={inputClass} />
        </label>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p role="status" className="text-sm text-trust-strong">
          {h ? "Changes saved. The daily import will leave this hackathon alone from now on." : "Hackathon created."}
        </p>
      )}
      <PrimaryButton type="submit" disabled={pending} className="self-start">
        {pending ? "Saving…" : h ? "Save changes" : "Create hackathon"}
      </PrimaryButton>
    </form>
  );
}
