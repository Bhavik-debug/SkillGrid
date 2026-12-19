"use client";

import { MAX_PROJECT_LINKS, projectLinkError } from "@/lib/schemas/url";

/** Up to three project links with inline errors. Used by onboarding and profile editing. */
export function ProjectLinksEditor({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const links = value.length > 0 ? value : [""];

  return (
    <div className="flex flex-col gap-2.5">
      {links.map((link, index) => {
        const error = projectLinkError(link);
        return (
          <div key={index}>
            <div className="flex items-center gap-2">
              <label className="flex min-w-0 flex-1 items-center overflow-hidden rounded-theme-md border border-border-strong bg-surface transition-colors focus-within:border-trust focus-within:ring-2 focus-within:ring-trust/25 hover:border-ink-muted focus-within:hover:border-trust">
                <span className="flex items-center self-stretch border-r border-border bg-surface-alt/60 px-3 font-mono text-[11px] font-medium text-ink-muted">
                  <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                  <span className="sr-only">Project link {index + 1}</span>
                </span>
                <input
                  type="url"
                  value={link}
                  onChange={(e) => onChange(links.map((l, i) => (i === index ? e.target.value : l)))}
                  aria-invalid={error !== null}
                  aria-describedby={error ? `project-error-${index}` : undefined}
                  placeholder="https://github.com/you/project"
                  className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm placeholder:text-ink-muted/60 focus:outline-none"
                />
              </label>
              {(links.length > 1 || link !== "") && (
                <button
                  type="button"
                  onClick={() => onChange(links.filter((_, i) => i !== index))}
                  aria-label={`Remove project link ${index + 1}`}
                  className="shrink-0 rounded-theme-sm px-2 py-1 text-xs font-medium text-ink-muted hover:text-danger"
                >
                  Remove
                </button>
              )}
            </div>
            {error && (
              <p id={`project-error-${index}`} role="alert" className="mt-1 text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        );
      })}
      {links.length < MAX_PROJECT_LINKS && (
        <button
          type="button"
          onClick={() => onChange([...links, ""])}
          className="inline-flex items-center gap-2 self-start rounded-theme-sm px-1 py-1 text-sm font-medium text-ink-muted transition hover:text-ink"
        >
          <span
            aria-hidden="true"
            className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-dashed border-border-strong text-[11px] leading-none"
          >
            +
          </span>
          Add another
        </button>
      )}
    </div>
  );
}
