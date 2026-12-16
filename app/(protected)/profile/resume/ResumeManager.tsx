"use client";

import { useId, useState, useTransition } from "react";

import { Eyebrow, Pill, PrimaryButton, SecondaryButton } from "@/app/ui/primitives";
import { usePolled } from "@/app/ui/use-polled";
import { useResumeUpload } from "@/app/ui/use-resume-upload";
import type { ResumeView } from "@/lib/resumes";

import { deleteResumeAction, retryResumeAction, selectResumeAction } from "./actions";

// Decorative cells in the drop zone; they fill once a file is chosen.
const PREVIEW_CELLS = ["bg-cell-1", "bg-cell-2", "bg-cell-3", "bg-cell-4", "bg-cell-2", "bg-cell-3", "bg-cell-4", "bg-cell-3"];

const isReading = (r: ResumeView) => r.status === "PENDING" || r.status === "PROCESSING";
const anyReading = (rs: ResumeView[]) => rs.some(isReading);

export function ResumeManager({ resumes: initial, ocr }: { resumes: ResumeView[]; ocr: boolean }) {
  const resumes = usePolled("/api/v1/me/resumes", initial, anyReading);

  return (
    <div className="flex flex-col gap-8">
      <UploadPanel ocr={ocr} />

      <section aria-labelledby="resume-ledger-heading">
        <div className="flex items-baseline justify-between gap-3 border-b border-border-strong pb-2">
          <h2 id="resume-ledger-heading">
            <Eyebrow>Uploaded resumes</Eyebrow>
          </h2>
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {resumes.length} {resumes.length === 1 ? "file" : "files"}
          </span>
        </div>
        {resumes.length === 0 ? (
          <p className="flex items-center gap-2 py-6 text-sm text-ink-muted">
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px] border border-dashed border-border-strong" />
            No resumes yet. Upload a PDF above and the skills it names become evidence on your profile.
          </p>
        ) : (
          <ol className="divide-y divide-border">
            {resumes.map((resume) => (
              <ResumeRow key={resume.id} resume={resume} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function UploadPanel({ ocr }: { ocr: boolean }) {
  const inputId = useId();
  const hintId = useId();
  const { inputRef, file, problem, pending, pick, submit } = useResumeUpload(() => {});

  return (
    <section aria-labelledby="upload-heading" className="rounded-theme-lg border border-border bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 id="upload-heading">
          <Eyebrow>Upload a new resume</Eyebrow>
        </h2>
        <span className="font-mono text-[11px] text-ink-muted">PDF · max 5MB</span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4 p-5"
      >
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!pending && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]);
          }}
          className={`relative rounded-theme-md border border-dashed bg-graph px-4 py-8 text-center transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-trust ${
            problem ? "border-danger/60" : "border-border-strong hover:border-trust"
          } ${pending ? "opacity-60" : ""}`}
        >
          <input
            ref={inputRef}
            id={inputId}
            name="resume"
            type="file"
            accept=".pdf,application/pdf"
            disabled={pending}
            aria-describedby={hintId}
            onChange={(e) => pick(e.currentTarget.files?.[0])}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
          <div aria-hidden="true" className="pointer-events-none mx-auto mb-3 grid w-max grid-cols-4 gap-[3px]">
            {PREVIEW_CELLS.map((cls, i) => (
              <span key={i} className={`h-2.5 w-2.5 rounded-[2px] ${file ? cls : "bg-cell-0"} transition-colors`} />
            ))}
          </div>
          <label htmlFor={inputId} className="pointer-events-none block text-sm font-semibold text-ink">
            {file ? <span className="break-all font-mono font-medium">{file.name}</span> : "Choose a PDF, or drop it here"}
          </label>
          <p id={hintId} className="pointer-events-none mt-1 font-mono text-xs text-ink-muted">
            {file ? formatBytes(file.size) : ocr ? "Text-based PDFs read best. Scanned ones go through OCR and take longer." : "Export it as text: scanned PDFs can't be read yet."}
          </p>
        </div>

        {problem && (
          <p role="alert" className="rounded-theme-sm border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm font-medium text-danger">
            {problem}
          </p>
        )}

        <PrimaryButton type="submit" disabled={pending || !file || !!problem} className="self-start">
          {pending ? "Uploading…" : "Upload and read skills"}
        </PrimaryButton>
      </form>
    </section>
  );
}

function ResumeRow({ resume }: { resume: ResumeView }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  function run(action: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>) {
    setError(null);
    startTransition(async () => {
      const result = await action(resume.id).catch(() => null);
      if (!result) setError("That didn't go through. Check your connection and try again.");
      else if (!result.ok) setError(result.error);
      setConfirming(false);
    });
  }

  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(
    new Date(resume.uploadedAt),
  );
  const small = "px-3 py-1.5 text-xs";

  return (
    <li
      className={`flex flex-col gap-3 py-4 ${resume.active ? "-mx-3 rounded-theme-md bg-trust/5 px-3" : ""}`}
      aria-current={resume.active ? "true" : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className={`mt-1 h-3 w-3 shrink-0 rounded-[3px] ${resume.active ? "bg-trust" : "border border-border-strong"}`}
          />
          <div className="min-w-0">
            <p className="break-all font-mono text-sm font-medium text-ink">{resume.filename}</p>
            <p className="mt-0.5 font-mono text-xs text-ink-muted">
              <time dateTime={resume.uploadedAt}>{date}</time>
              {resume.usedOcr && " · scanned, read via OCR"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resume.active && (
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-trust-strong">Current</span>
          )}
          {!resume.active && resume.status === "DONE" && (
            <SecondaryButton type="button" onClick={() => run(selectResumeAction)} disabled={isPending} className={small}>
              Make current
            </SecondaryButton>
          )}
          {resume.status === "FAILED" && (
            <SecondaryButton type="button" onClick={() => run(retryResumeAction)} disabled={isPending} className={small}>
              Try again
            </SecondaryButton>
          )}
          {confirming ? (
            <>
              <SecondaryButton type="button" onClick={() => run(deleteResumeAction)} disabled={isPending} className={`${small} text-danger`}>
                {isPending ? "Deleting…" : "Delete file and its evidence"}
              </SecondaryButton>
              <SecondaryButton type="button" onClick={() => setConfirming(false)} disabled={isPending} className={small}>
                Keep
              </SecondaryButton>
            </>
          ) : (
            <SecondaryButton
              type="button"
              onClick={() => setConfirming(true)}
              disabled={isPending}
              aria-label={`Delete ${resume.filename}`}
              className={small}
            >
              Delete
            </SecondaryButton>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="pl-6 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 pl-6" aria-live="polite">
        {isReading(resume) ? (
          <span role="status" className="text-sm text-ink-muted motion-safe:animate-pulse">
            Reading text and matching skills…
          </span>
        ) : resume.status === "FAILED" ? (
          <span className="text-sm text-danger">
            {resume.error}
            <span className="ml-2 font-mono text-xs text-ink-muted">Reference {resume.reference}</span>
          </span>
        ) : resume.skills.length > 0 ? (
          resume.skills.map(({ slug, name, impliedBy }) => (
            <Pill key={slug} tone={impliedBy ? "neutral" : "trust"}>
              {name}
              {impliedBy && <span className="ml-1 text-ink-muted">via {impliedBy}</span>}
            </Pill>
          ))
        ) : (
          <span className="text-xs text-ink-muted">No skills from the catalog were found in this file.</span>
        )}
      </div>
    </li>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
