import Link from "next/link";

import { Eyebrow, buttonBase, primaryButtonClass } from "./primitives";

/** Shared look of the "not found" and "something broke" pages. */
export function StatusPage({ eyebrow, title, children, action }: { eyebrow: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-4 py-20 sm:px-6">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">{title}</h1>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-ink-muted">{children}</div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {action}
        <Link href="/dashboard" className={action ? "text-sm font-medium text-ink underline underline-offset-4" : `${buttonBase} ${primaryButtonClass}`}>
          Go to the dashboard
        </Link>
      </div>
    </main>
  );
}
