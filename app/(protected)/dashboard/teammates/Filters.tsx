import Link from "next/link";

import { PrimaryButton, secondaryButtonClass, buttonBase } from "@/app/ui/primitives";
import { SkillChips, type ChosenSkill } from "@/app/ui/skill-picker/SkillChips";
import { TEAMMATE_SORTS, TEAMMATE_SORT_LABELS, type TeammateFilters } from "@/lib/discovery-core";
import {
  AVAILABILITY_LABELS,
  AVAILABILITY_OPTIONS,
  INTEREST_TAGS,
} from "@/lib/onboarding-options";

const fieldClass =
  "w-full rounded-theme-md border border-border-strong bg-surface px-3 py-2 text-sm text-ink";

// A plain GET form: every filter lives in the URL, so views can be linked.
export function Filters({
  filters,
  skills,
  hackathons,
}: {
  filters: TeammateFilters;
  skills: ChosenSkill[];
  hackathons: { slug: string; name: string }[];
}) {
  return (
    <form
      method="get"
      className="grid grid-cols-1 gap-4 rounded-theme-lg border border-border bg-surface p-5 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div className="sm:col-span-2 lg:col-span-4">
        <SkillChips
          name="skill"
          value="slugs"
          label="Skills"
          hint="Up to three. People shown have all of them."
          max={3}
          initial={skills}
        />
      </div>

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
        Interest
        <select name="interest" defaultValue={filters.interest ?? ""} className={fieldClass}>
          <option value="">Any</option>
          {INTEREST_TAGS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
        Availability
        <select name="availability" defaultValue={filters.availability ?? ""} className={fieldClass}>
          <option value="">Any</option>
          {AVAILABILITY_OPTIONS.map((a) => (
            <option key={a} value={a}>
              {AVAILABILITY_LABELS[a]}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted sm:col-span-2">
        Looking for a team at
        <select name="hackathon" defaultValue={filters.hackathon ?? ""} className={fieldClass}>
          <option value="">Any</option>
          {hackathons.map((h) => (
            <option key={h.slug} value={h.slug}>
              {h.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted sm:col-span-1 lg:col-span-2">
        Minimum score on those skills
        <select name="minScore" defaultValue={String(filters.minScore)} className={fieldClass}>
          {[...new Set([0, 20, 40, 60, 80, filters.minScore])].sort((a, b) => a - b).map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "Any" : `${n} or more`}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted sm:col-span-1 lg:col-span-2">
        Sort by
        <select name="sort" defaultValue={filters.sort} className={fieldClass}>
          {TEAMMATE_SORTS.map((s) => (
            <option key={s} value={s}>
              {TEAMMATE_SORT_LABELS[s]}
            </option>
          ))}
        </select>
      </label>

      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <PrimaryButton type="submit" className="px-4 py-2 text-xs">
          Apply filters
        </PrimaryButton>
        <Link
          href="/dashboard/teammates"
          className={`${buttonBase} ${secondaryButtonClass} px-4 py-2 text-xs`}
        >
          Clear
        </Link>
      </div>
    </form>
  );
}
