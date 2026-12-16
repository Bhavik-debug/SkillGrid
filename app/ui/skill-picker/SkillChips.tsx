"use client";

import { useState } from "react";

import { SkillSearch } from "./SkillSearch";

export const PRIORITY_LABELS = { 3: "Must have", 2: "Important", 1: "Nice to have" } as const;
export type Priority = keyof typeof PRIORITY_LABELS;
export type ChosenSkill = { slug: string; name: string; priority?: Priority };

/**
 * Picks up to `max` catalog skills for a plain HTML form. Only skills that
 * exist can be chosen, so nothing is silently dropped on submit.
 *
 * `value="slugs"` posts one `name` field per skill (good for GET filters);
 * `value="needs"` posts a single JSON field of { slug, priority } and shows a
 * priority for each skill.
 */
export function SkillChips({
  name,
  label,
  hint,
  max,
  initial,
  value,
}: {
  name: string;
  label: string;
  hint?: string;
  max: number;
  initial: ChosenSkill[];
  value: "slugs" | "needs";
}) {
  const [chosen, setChosen] = useState<ChosenSkill[]>(initial);
  const full = chosen.length >= max;
  const priorityOf = (s: ChosenSkill): Priority => s.priority ?? 2;

  return (
    <div className="flex flex-col gap-2">
      {value === "needs" ? (
        <input type="hidden" name={name} value={JSON.stringify(chosen.map((s) => ({ slug: s.slug, priority: priorityOf(s) })))} />
      ) : (
        chosen.map((s) => <input key={s.slug} type="hidden" name={name} value={s.slug} />)
      )}
      <SkillSearch
        ownedSlugs={new Set(chosen.map((s) => s.slug))}
        onAdd={(s) => setChosen((prev) => (prev.length >= max ? prev : [...prev, { slug: s.slug, name: s.name }]))}
        label={label}
        placeholder={full ? `That's the limit of ${max}` : "Type a skill, e.g. React"}
        disabled={full}
      />
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      {chosen.length > 0 && (
        <ul aria-label="Chosen skills" className="flex flex-wrap gap-2">
          {chosen.map((s) => (
            <li key={s.slug} className="flex items-center gap-2 rounded-theme-sm border border-border-strong bg-surface-alt py-1 pl-2.5 pr-1 text-xs font-medium text-ink">
              {s.name}
              {value === "needs" && (
                <select
                  aria-label={`How much you need ${s.name}`}
                  value={priorityOf(s)}
                  onChange={(e) => {
                    const priority = Number(e.target.value) as Priority;
                    setChosen((prev) => prev.map((x) => (x.slug === s.slug ? { ...x, priority } : x)));
                  }}
                  className="rounded-theme-sm border border-border bg-surface px-1 py-0.5 text-xs text-ink"
                >
                  {([3, 2, 1] as const).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                aria-label={`Remove ${s.name}`}
                onClick={() => setChosen((prev) => prev.filter((x) => x.slug !== s.slug))}
                className="flex h-6 w-6 items-center justify-center rounded-theme-sm text-ink-muted hover:bg-surface hover:text-ink"
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
