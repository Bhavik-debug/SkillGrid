// Times inside notification text. They are stored as ISO timestamps and turned
// into local time when shown, because only then is the reader's zone known.

/** Used until someone picks a zone: the campus this runs for, like hackathon pages. */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const formatters = new Map<string, Intl.DateTimeFormat>();

/** "17 Dec 2026, 9:00 am IST". An unknown zone falls back to the default. */
export function formatInZone(at: Date, timeZone: string | null | undefined): string {
  const zone = timeZone || DEFAULT_TIME_ZONE;
  let f = formatters.get(zone);
  if (!f) {
    const options = { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" } as const;
    try {
      f = new Intl.DateTimeFormat("en-IN", { ...options, timeZone: zone });
    } catch {
      f = new Intl.DateTimeFormat("en-IN", { ...options, timeZone: DEFAULT_TIME_ZONE });
    }
    formatters.set(zone, f);
  }
  return f.format(at);
}

// The second form is how reminders were written before: "Thu, 17 Dec 2026 03:30:00 GMT".
const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z|[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT/g;

/** Splits text into plain strings and the moments it mentions. */
export function splitTimes(text: string): (string | Date)[] {
  const out: (string | Date)[] = [];
  let from = 0;
  for (const m of text.matchAll(TIMESTAMP)) {
    const at = new Date(m[0]);
    if (Number.isNaN(at.getTime())) continue;
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push(at);
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

export function localiseTimes(text: string, timeZone: string | null | undefined): string {
  return splitTimes(text)
    .map((part) => (typeof part === "string" ? part : formatInZone(part, timeZone)))
    .join("");
}
