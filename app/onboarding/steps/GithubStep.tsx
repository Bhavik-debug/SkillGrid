"use client";

import { ConnectGithubButton } from "@/app/ui/ConnectGithubButton";
import { TrustBadge } from "@/app/ui/primitives";
import type { GithubStatus } from "@/lib/github";
import { StepShell } from "./StepShell";

// Connecting leaves the site for GitHub's consent screen and comes back here.
// The sync that follows runs in the background, so nobody waits for it.
export function GithubStep({
  configured,
  status,
  connectionError,
  onContinue,
  onSkip,
  onBack,
}: {
  configured: boolean;
  status: GithubStatus | null;
  connectionError: string | null;
  onContinue: () => void;
  onSkip: () => void;
  onBack?: () => void;
}) {
  return (
    <StepShell
      title="Link your GitHub"
      description="Optional. Connecting pulls your public repo languages and topics in as evidence."
      onContinue={onContinue}
      onSkip={onSkip}
      onBack={onBack}
    >
      <div className="flex flex-col gap-4">
        {connectionError && (
          <p role="alert" className="rounded-theme-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
            {connectionError} You can also skip this and connect later from your profile.
          </p>
        )}

        <div
          className={`flex flex-col gap-4 rounded-theme-md border p-4 sm:flex-row sm:items-center sm:justify-between ${
            status ? "border-trust/30 bg-trust/[0.06]" : "border-border bg-surface-alt/40"
          }`}
        >
          <div className="flex flex-col gap-1.5">
            {status ? (
              <>
                <TrustBadge className="self-start">Connected as @{status.username}</TrustBadge>
                <p className="text-sm text-ink-muted">{describe(status)}</p>
              </>
            ) : (
              <>
                <TrustBadge pending className="self-start">
                  Not connected
                </TrustBadge>
                <p className="text-sm text-ink-muted">{configured
                    ? "You'll go to GitHub to approve, then come straight back here."
                    : "Skip this step. Everything else works without it."}</p>
              </>
            )}
          </div>
          {!status && <ConnectGithubButton configured={configured} returnTo="/onboarding" className="shrink-0" />}
        </div>

        <p className="text-xs text-ink-muted">We only read your public profile and repos. Nothing is posted on your behalf.</p>
      </div>
    </StepShell>
  );
}

function describe(s: GithubStatus): string {
  if (s.status === "FAILED") return s.error ?? "We couldn't read your repositories yet. We'll keep trying.";
  if (s.status !== "OK") return "Reading your public repositories. You can carry on; this finishes in the background.";
  return `${s.skillCount} ${s.skillCount === 1 ? "skill" : "skills"} found in ${s.repoCount} public ${s.repoCount === 1 ? "repository" : "repositories"}.`;
}
