"use client";

import { useEffect, useState } from "react";

const POLL_MS = 1500;

/**
 * Server-rendered data that refreshes itself from a /api/v1 GET while `busy`
 * says work is still running. A new `initial` from the server always wins.
 */
export function usePolled<T>(url: string, initial: T, busy: (value: T) => boolean): T {
  const [state, setState] = useState({ seed: initial, value: initial });
  if (state.seed !== initial) setState({ seed: initial, value: initial });
  const value = state.seed === initial ? state.value : initial;
  const active = busy(value);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok || stopped) return;
        const body = (await res.json()) as { data: T };
        if (!stopped) setState((s) => ({ ...s, value: body.data }));
      } catch {
        // Offline for a moment: the next tick tries again.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [active, url]);

  return value;
}
