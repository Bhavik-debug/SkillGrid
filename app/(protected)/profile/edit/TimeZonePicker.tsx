"use client";

import { useId, useState } from "react";

import { searchTimeZones, type TimeZoneOption } from "@/lib/time-zones";

const label = (id: string) => id.replaceAll("_", " ");

/** Type-ahead over all IANA time zones: an ARIA combobox with the list inline, like SkillSearch. */
export function TimeZonePicker({
  options,
  value,
  detected,
  onChange,
}: {
  options: TimeZoneOption[];
  value: string | null;
  /** True while `value` is the browser's zone and hasn't been saved yet. */
  detected: boolean;
  onChange: (zone: string | null) => void;
}) {
  const inputId = useId();
  const listId = useId();
  const hintId = useId();
  // Null while closed: the box then shows the chosen zone, not a search.
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = query !== null;
  const results = open ? searchTimeZones(options, query) : [];
  const chosen = options.find((o) => o.id === value);

  function choose(zone: string | null) {
    onChange(zone);
    setQuery(null);
    setActive(0);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setQuery("");
      else setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp" && open) {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault(); // picks a zone, doesn't submit the form
      if (results[active]) choose(results[active].id);
    } else if (e.key === "Escape" && open) {
      setQuery(null);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-ink">
        Time zone (optional)
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          aria-describedby={hintId}
          autoComplete="off"
          placeholder="Not set. Type a city, e.g. Kolkata"
          value={query ?? (value ? label(value) : "")}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onBlur={() => setQuery(null)}
          onKeyDown={onKeyDown}
          className="w-full min-w-0 rounded-theme-md border border-border-strong bg-surface px-3 py-2 text-sm text-ink"
        />
        {value && (
          <button type="button" onClick={() => choose(null)} className="shrink-0 rounded-theme-sm px-2 text-xs font-medium text-ink-muted hover:text-ink" aria-label="Clear time zone">
            Clear
          </button>
        )}
      </div>
      <ul id={listId} role="listbox" aria-label="Matching time zones" className={results.length > 0 ? "overflow-hidden rounded-theme-md border border-border bg-surface" : "hidden"}>
        {results.map((o, i) => (
          <li
            key={o.id}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o.id)}
            onMouseEnter={() => setActive(i)}
            className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm text-ink ${i === active ? "bg-surface-alt" : ""}`}
          >
            <span className="min-w-0 truncate">{label(o.id)}</span>
            <span className="shrink-0 font-mono text-xs text-ink-muted">{o.offset}</span>
          </li>
        ))}
      </ul>
      <p id={hintId} aria-live="polite" className="text-xs text-ink-muted">
        {open && results.length === 0
          ? "No time zone matches. Try a large city nearby."
          : detected
            ? `${chosen?.offset ?? ""} now. Taken from your browser; save to keep it.`
            : chosen
              ? `${chosen.offset} now.`
              : "Reminders use Indian time until you pick one."}
      </p>
    </div>
  );
}
