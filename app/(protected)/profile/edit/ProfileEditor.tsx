"use client";

import { useState, useTransition } from "react";

import { ProjectLinksEditor } from "@/app/ui/ProjectLinksEditor";
import { PrimaryButton } from "@/app/ui/primitives";
import {
  AVAILABILITY_LABELS,
  AVAILABILITY_OPTIONS,
  DAY_PARTS,
  DAY_PART_LABELS,
  INTEREST_TAGS,
  type AvailabilityOption,
  type DayPartOption,
} from "@/lib/onboarding-options";
import { projectLinkError } from "@/lib/schemas/url";

import { saveProfileAction } from "../actions";

const MAX_BIO = 400;
const fieldClass = "w-full rounded-theme-md border border-border-strong bg-surface px-3 py-2 text-sm text-ink";
const legendClass = "text-sm font-medium text-ink";

type Values = {
  bio: string | null;
  interestTags: string[];
  availability: AvailabilityOption | null;
  timeZone: string | null;
  preferredHours: DayPartOption[];
  projectLinks: string[];
};

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export function ProfileEditor({ profile, timeZones }: { profile: Values; timeZones: string[] }) {
  const [v, setV] = useState<Values>(profile);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, startTransition] = useTransition();

  function patch(next: Partial<Values>) {
    setV((prev) => ({ ...prev, ...next }));
    setResult(null); // an old message no longer describes the form
  }

  const linksOk = v.projectLinks.every((l) => projectLinkError(l) === null);
  const problem =
    v.interestTags.length === 0 ? "Pick at least one interest." : !v.availability ? "Pick your availability." : !linksOk ? "Fix or remove the highlighted link." : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return;
    startTransition(async () => {
      setResult(await saveProfileAction({ ...v, bio: v.bio ?? "", timeZone: v.timeZone || null }));
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-7">
      <label className="flex flex-col gap-1.5">
        <span className={legendClass}>Bio</span>
        <textarea
          value={v.bio ?? ""}
          onChange={(e) => patch({ bio: e.target.value })}
          maxLength={MAX_BIO}
          rows={3}
          placeholder="What you like building, and what you want from a team"
          className={fieldClass}
        />
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {(v.bio ?? "").length}/{MAX_BIO}
        </span>
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className={`${legendClass} mb-2`}>Interests</legend>
        <div className="flex flex-wrap gap-2">
          {INTEREST_TAGS.map((tag) => (
            <label
              key={tag}
              className="flex cursor-pointer items-center gap-2 rounded-theme-sm border border-border-strong px-2.5 py-1.5 text-sm text-ink has-checked:border-trust has-checked:bg-trust/10"
            >
              <input
                type="checkbox"
                checked={v.interestTags.includes(tag)}
                onChange={() => patch({ interestTags: toggle(v.interestTags, tag) })}
                className="accent-[var(--trust)]"
              />
              {tag}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={`${legendClass} mb-2`}>Availability</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {AVAILABILITY_OPTIONS.map((a) => (
            <label key={a} className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="availability"
                checked={v.availability === a}
                onChange={() => patch({ availability: a })}
                className="accent-[var(--trust)]"
              />
              {AVAILABILITY_LABELS[a]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-6 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={legendClass}>Time zone (optional)</span>
          <select value={v.timeZone ?? ""} onChange={(e) => patch({ timeZone: e.target.value || null })} className={fieldClass}>
            <option value="">Not set</option>
            {/* A stored zone the server's list lacks (an alias) must stay selectable. */}
            {v.timeZone && !timeZones.includes(v.timeZone) && <option value={v.timeZone}>{v.timeZone}</option>}
            {timeZones.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend className={`${legendClass} mb-2`}>Hours you like to work (optional)</legend>
          <div className="flex flex-col gap-1.5">
            {DAY_PARTS.map((h) => (
              <label key={h} className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={v.preferredHours.includes(h)}
                  onChange={() => patch({ preferredHours: toggle(v.preferredHours, h) })}
                  className="accent-[var(--trust)]"
                />
                {DAY_PART_LABELS[h]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <p className="-mt-4 text-xs text-ink-muted">
        With both set, recommendations favour people whose working hours overlap with your team&apos;s.
      </p>

      <fieldset>
        <legend className={`${legendClass} mb-2`}>Projects</legend>
        <ProjectLinksEditor value={v.projectLinks} onChange={(projectLinks) => patch({ projectLinks })} />
      </fieldset>

      <div className="flex flex-col gap-2 border-t border-border pt-5">
        <PrimaryButton type="submit" disabled={saving || problem !== null} className="w-fit">
          {saving ? "Saving…" : "Save changes"}
        </PrimaryButton>
        {problem && <p className="text-sm text-ink-muted">{problem}</p>}
        {result && (
          <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-trust-strong" : "text-danger"}`}>
            {result.message}
          </p>
        )}
      </div>
    </form>
  );
}
