"use client";

import { useState } from "react";

import { retryResumeAction } from "@/app/(protected)/profile/resume/actions";
import { Pill, PrimaryButton, SecondaryButton, TrustBadge } from "@/app/ui/primitives";
import { useResumeUpload } from "@/app/ui/use-resume-upload";
import type { ResumeView } from "@/lib/resumes";

import { ArrowRight, StepCard, StepFooter, StepHeading } from "./StepShell";

/**
 * Upload, then follow the file while it is read in the background. Reading
 * never blocks setup: "Continue" works as soon as the file is stored.
 */
export function ResumeStep({
  resume,
  ocr,
  onContinue,
  onSwitchToManual,
}: {
  /** Whether this server can read scanned PDFs. */
  ocr: boolean;
  /** The latest upload, kept up to date by the wizard. */
  resume: ResumeView | null;
  onContinue: () => void;
  onSwitchToManual: () => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const { inputRef, file, problem, pending, pick, submit } = useResumeUpload(() => setReplacing(false));
  const [dragging, setDragging] = useState(false);

  const reading = resume?.status === "PENDING" || resume?.status === "PROCESSING";
  const showUpload = !resume || replacing || resume.status === "FAILED";
  // One message at a time. A newly chosen file replaces the last attempt's error.
  const error = problem ?? (!file && !pending && resume?.status === "FAILED" ? resume.error : null);

  return (
    <StepCard>
      <StepHeading
        title="Upload your resume"
        description={`PDF only, up to 5MB. We check it's really a resume, then pull skill tags from it.${ocr ? "" : " Scanned PDFs can't be read yet."}`}
        aside={<TrustBadge pending={resume?.status !== "DONE"}>Counts as evidence</TrustBadge>}
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (showUpload) submit();
          else onContinue();
        }}
      >
        <div className="flex flex-col gap-4 px-5 pb-6 sm:px-7">
          {showUpload ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                if (!pending) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!pending && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]);
              }}
              className={`group relative flex flex-col items-center gap-4 rounded-theme-md border-2 border-dashed px-5 py-9 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-trust ${
                pending
                  ? "cursor-wait border-trust/40 bg-trust/[0.04]"
                  : "cursor-pointer " +
                    (dragging
                      ? "border-trust bg-trust/[0.06]"
                      : error
                        ? "border-danger/50 bg-surface hover:border-danger"
                        : file
                          ? "border-trust/50 bg-surface hover:border-trust"
                          : "border-border-strong bg-surface-alt/30 hover:border-ink-muted")
              }`}
            >
              <input
                ref={inputRef}
                name="resume"
                type="file"
                accept=".pdf,application/pdf"
                disabled={pending}
                aria-describedby={error ? "resume-error" : undefined}
                onChange={(e) => pick(e.target.files?.[0])}
                className="sr-only"
              />
              <ScanCells active={pending} filled={!!file && !error} />
              {file ? (
                <span className="flex max-w-full flex-col gap-1" role={pending ? "status" : undefined}>
                  <span className="truncate font-semibold">{pending ? `Uploading ${file.name}…` : file.name}</span>
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                    {formatSize(file.size)}
                    {!pending && (
                      <>
                        {" "}
                        · <span className="text-ink underline underline-offset-2">Choose a different file</span>
                      </>
                    )}
                  </span>
                </span>
              ) : (
                <span className="flex flex-col gap-1">
                  <span className="font-semibold">
                    {dragging ? (
                      "Drop your PDF here"
                    ) : (
                      <>
                        Drop your PDF here, or <span className="text-trust-strong underline underline-offset-2">browse</span>
                      </>
                    )}
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">PDF · max 5MB</span>
                </span>
              )}
            </label>
          ) : (
            <div
              role="status"
              className="flex flex-col items-center gap-4 rounded-theme-md border border-border bg-surface-alt/30 px-5 py-8 text-center"
            >
              <ScanCells active={reading} filled={!reading} />
              <div className="flex max-w-full flex-col gap-1">
                <span className="truncate font-semibold">{resume.filename}</span>
                <span className="text-sm text-ink-muted">
                  {reading
                    ? "Reading it and matching skills. You can continue; this finishes in the background."
                    : resume.skills.length > 0
                      ? `${resume.skills.length} ${resume.skills.length === 1 ? "skill" : "skills"} found.`
                      : "We read it, but found no skills from the catalog. You can add them yourself next."}
                </span>
              </div>
              {resume.skills.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {resume.skills.map((s) => (
                    <Pill key={s.slug} tone={s.impliedBy ? "neutral" : "trust"}>
                      {s.name}
                      {s.impliedBy && <span className="ml-1 text-ink-muted">via {s.impliedBy}</span>}
                    </Pill>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <div id="resume-error" role="alert" className="flex flex-col gap-3 rounded-theme-md border border-danger/30 bg-danger/5 p-4">
              <p className="text-sm text-danger">
                {!problem && resume ? `${resume.filename}: ` : ""}
                {error}
                {!problem && resume && <span className="ml-2 font-mono text-xs text-ink-muted">Reference {resume.reference}</span>}
              </p>
              <div className="flex flex-wrap gap-4">
                {!problem && resume && (
                  <button
                    type="button"
                    onClick={() => void retryResumeAction(resume.id)}
                    className="rounded-theme-sm text-sm font-semibold text-ink underline decoration-border-strong underline-offset-4 hover:decoration-ink"
                  >
                    Try reading it again
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSwitchToManual}
                  className="rounded-theme-sm text-sm font-semibold text-ink underline decoration-border-strong underline-offset-4 hover:decoration-ink"
                >
                  Continue manually instead
                </button>
              </div>
            </div>
          )}
        </div>

        <StepFooter
          actions={
            <>
              {!showUpload && (
                <SecondaryButton type="button" onClick={() => setReplacing(true)}>
                  Upload a different file
                </SecondaryButton>
              )}
              <PrimaryButton type="submit" disabled={pending || (showUpload && (!file || !!problem))}>
                {pending ? "Uploading…" : showUpload ? "Upload" : "Continue"}
                {!pending && !showUpload && <ArrowRight />}
              </PrimaryButton>
            </>
          }
        />
      </form>
    </StepCard>
  );
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// A 3x5 patch of grid cells: empty while idle, filled once a file is
// picked, and sweeping while the server checks and parses it.
function ScanCells({ active, filled }: { active: boolean; filled: boolean }) {
  return (
    <span aria-hidden="true" className="grid grid-cols-5 gap-[3px]">
      {Array.from({ length: 15 }, (_, i) => {
        const col = i % 5;
        const row = Math.floor(i / 5);
        return (
          <span
            key={i}
            className={`h-3.5 w-3.5 rounded-[3px] transition-colors duration-300 ${
              active ? "bg-cell-2 motion-safe:animate-pulse" : filled ? (i % 3 === 0 ? "bg-cell-2" : "bg-trust") : "bg-cell-0"
            }`}
            style={active ? { animationDelay: `${(col + row) * 120}ms` } : { transitionDelay: `${(col + row) * 30}ms` }}
          />
        );
      })}
    </span>
  );
}
