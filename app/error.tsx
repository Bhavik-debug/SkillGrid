"use client";

import { PrimaryButton } from "@/app/ui/primitives";
import { StatusPage } from "@/app/ui/StatusPage";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <StatusPage
      eyebrow="Error"
      title="Something went wrong on our side"
      action={
        <PrimaryButton type="button" onClick={retry}>
          Try again
        </PrimaryButton>
      }
    >
      <p>This page couldn&apos;t be loaded. Nothing you saved earlier is lost.</p>
      {error.digest && (
        <p>
          If it keeps happening, report it with reference <span className="font-mono text-ink">{error.digest}</span>.
        </p>
      )}
    </StatusPage>
  );
}
