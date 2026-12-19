"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { SecondaryButton } from "@/app/ui/primitives";

import { disconnectGithubAction, syncGithubAction, type ProfileActionState } from "./actions";

const small = "px-3 py-1.5 text-xs";

/** Sync and disconnect. While a sync runs, the page refreshes itself until it finishes. */
export function GithubControls({ busy }: { busy: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<ProfileActionState>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!busy) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (++tries > 40) clearInterval(timer);
      else if (document.visibilityState === "visible") router.refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [busy, router]);

  const run = (action: () => Promise<ProfileActionState>) =>
    startTransition(async () => {
      setResult(await action());
      setConfirming(false);
    });

  return (
    <div className="flex flex-col gap-1.5 sm:items-end">
      <div className="flex flex-wrap gap-2">
        {confirming ? (
          <>
            <SecondaryButton type="button" disabled={pending} className={`${small} text-danger`} onClick={() => run(disconnectGithubAction)}>
              Yes, remove its evidence
            </SecondaryButton>
            <SecondaryButton type="button" disabled={pending} className={small} onClick={() => setConfirming(false)}>
              Keep it
            </SecondaryButton>
          </>
        ) : (
          <>
            <SecondaryButton type="button" disabled={pending || busy} className={small} onClick={() => run(syncGithubAction)}>
              {busy ? "Syncing…" : "Sync now"}
            </SecondaryButton>
            <SecondaryButton type="button" disabled={pending} className={small} onClick={() => setConfirming(true)}>
              Disconnect
            </SecondaryButton>
          </>
        )}
      </div>
      {result && (
        <p role={result.ok ? "status" : "alert"} className={`max-w-xs text-xs ${result.ok ? "text-ink-muted" : "text-danger"}`}>
          {result.message}
        </p>
      )}
    </div>
  );
}
