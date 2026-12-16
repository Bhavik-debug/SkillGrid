"use client";

import { ProjectLinksEditor } from "@/app/ui/ProjectLinksEditor";
import { MAX_PROJECT_LINKS, projectLinkError } from "@/lib/schemas/url";

import { StepShell } from "./StepShell";

// Optional, up to three project links.
export function ProjectsStep({
  value,
  onChange,
  onContinue,
  onSkip,
  onBack,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  onContinue: () => void;
  onSkip: () => void;
  onBack?: () => void;
}) {
  return (
    <StepShell
      title="Show off a project or two"
      description={`Optional. Add up to ${MAX_PROJECT_LINKS} links to repos, demos or write-ups.`}
      aside={
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted sm:pt-2">
          <span className="text-ink tabular-nums">{value.filter((l) => l.trim() !== "").length}</span> of {MAX_PROJECT_LINKS}
        </p>
      }
      onContinue={onContinue}
      continueDisabled={value.some((l) => projectLinkError(l) !== null)}
      disabledHint="Fix or clear the highlighted link."
      onSkip={() => {
        // Skipping mustn't carry a half-typed link into the review step.
        onChange(value.filter((l) => projectLinkError(l) === null));
        onSkip();
      }}
      onBack={onBack}
    >
      <ProjectLinksEditor value={value} onChange={onChange} />
    </StepShell>
  );
}
