// Preferred parts of the day, converted to hours of the UTC day so two people
// in different time zones can be compared. Pure apart from Intl's zone data.

import type { DayPartOption } from "@/lib/onboarding-options";

const START: Record<DayPartOption, number> = { NIGHT: 0, MORNING: 6, AFTERNOON: 12, EVENING: 18 };
const PART_LENGTH = 6;

/** Offset of a time zone from UTC in hours, possibly fractional (India is 5.5). */
export function utcOffsetHours(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name ?? "");
  if (!m?.[1]) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60);
}

/** Null when the person gave no hours or no time zone: unknown isn't the same as "never". */
export function workingHoursUtc(
  parts: readonly DayPartOption[] | null | undefined,
  timeZone: string | null | undefined,
  at: Date = new Date(),
): number[] | null {
  if (!parts?.length || !timeZone) return null;
  let offset: number;
  try {
    offset = utcOffsetHours(timeZone, at);
  } catch {
    return null; // a zone this runtime doesn't know
  }
  const hours = parts.flatMap((p) => Array.from({ length: PART_LENGTH }, (_, i) => Math.floor((((START[p] + i - offset) % 24) + 24) % 24)));
  return [...new Set(hours)].sort((a, b) => a - b);
}
