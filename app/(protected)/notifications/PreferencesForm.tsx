"use client";

import { useActionState } from "react";

import { PrimaryButton } from "@/app/ui/primitives";
import { NOTIFICATION_LABELS, type NotificationTypeName } from "@/lib/notifications-core";

import { savePreferencesAction, type PrefsState } from "./actions";

export function PreferencesForm({
  prefs,
  emailEnabled,
}: {
  prefs: { type: NotificationTypeName; inApp: boolean; email: boolean }[];
  emailEnabled: boolean;
}) {
  const [state, save, saving] = useActionState<PrefsState, FormData>(savePreferencesAction, null);
  return (
    <form action={save} className="flex flex-col gap-4">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-muted">
            <th className="py-2 font-medium">Event</th>
            <th className="w-20 py-2 text-center font-medium">In app</th>
            <th className="w-20 py-2 text-center font-medium">Email</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {prefs.map((p) => (
            <tr key={p.type}>
              <td className="py-2 text-ink">{NOTIFICATION_LABELS[p.type]}</td>
              <td className="py-2 text-center">
                <input type="checkbox" name={`${p.type}:inApp`} defaultChecked={p.inApp} aria-label={`${NOTIFICATION_LABELS[p.type]} in app`} />
              </td>
              <td className="py-2 text-center">
                <input type="checkbox" name={`${p.type}:email`} defaultChecked={p.email} aria-label={`${NOTIFICATION_LABELS[p.type]} by email`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!emailEnabled && (
        <p className="text-xs text-ink-muted">Email delivery isn&apos;t configured on this server, so email settings are saved but not sent.</p>
      )}
      <div className="flex items-center gap-3">
        <PrimaryButton type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save preferences"}
        </PrimaryButton>
        {state && (
          <p role="status" className={`text-sm ${state.ok ? "text-trust-strong" : "text-danger"}`}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
