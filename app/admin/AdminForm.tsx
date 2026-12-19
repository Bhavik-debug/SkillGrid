"use client";

import { useActionState } from "react";

export type AdminActionState = { ok: boolean; message: string } | null;

/** A small form around one admin action that shows what happened, success or not. */
export function AdminForm({
  action,
  values,
  label,
  busyLabel = "Saving…",
  danger = false,
  children,
}: {
  action: (prev: AdminActionState, form: FormData) => Promise<AdminActionState>;
  values: Record<string, string>;
  label: string;
  busyLabel?: string;
  danger?: boolean;
  children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState<AdminActionState, FormData>(action, null);
  return (
    <form action={run} className="flex flex-col gap-1.5">
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex flex-wrap items-end gap-2">
        {children}
        <button
          type="submit"
          disabled={pending}
          className={`rounded-theme-sm border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold transition-colors hover:border-ink hover:bg-surface-alt disabled:opacity-40 ${danger ? "text-danger" : "text-ink"}`}
        >
          {pending ? busyLabel : label}
        </button>
      </div>
      {state && (
        <p role={state.ok ? "status" : "alert"} className={`text-xs ${state.ok ? "text-trust-strong" : "text-danger"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}
