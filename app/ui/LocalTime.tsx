"use client";

import { useSyncExternalStore } from "react";

import { formatInZone } from "@/lib/local-time";

const never = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * A moment in the reader's time zone: the one on their profile, otherwise the
 * browser's. The server can't know the browser's, so it renders the default
 * and the browser corrects it after hydration.
 */
export function LocalTime({ iso, timeZone }: { iso: string; timeZone: string | null }) {
  const detected = useSyncExternalStore(never, browserZone, () => null);
  return <time dateTime={iso}>{formatInZone(new Date(iso), timeZone ?? detected)}</time>;
}
