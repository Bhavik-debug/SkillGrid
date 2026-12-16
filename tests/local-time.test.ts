import { describe, expect, it } from "vitest";

import { formatInZone, localiseTimes, splitTimes } from "@/lib/local-time";

const START = "2026-12-17T03:30:00.000Z";

describe("times in notifications", () => {
  it("are shown in the reader's zone, and in Indian time when there is none", () => {
    expect(formatInZone(new Date(START), null)).toBe("17 Dec 2026, 9:00 am IST");
    expect(formatInZone(new Date(START), "America/New_York")).toMatch(/^16 Dec 2026, 10:30 pm /);
    expect(formatInZone(new Date(START), "Mars/X")).toBe("17 Dec 2026, 9:00 am IST");
  });

  it("are found in new notifications and in the raw UTC ones sent before", () => {
    const want = "HackNorth: Polar Edition starts on 17 Dec 2026, 9:00 am IST.";
    expect(localiseTimes(`HackNorth: Polar Edition starts on ${START}.`, null)).toBe(want);
    expect(localiseTimes("HackNorth: Polar Edition starts on Thu, 17 Dec 2026 03:30:00 GMT.", "Asia/Kolkata")).toBe(want);
  });

  it("leave other text alone", () => {
    for (const text of ["", "Join Team 2026-12 for GMT Hack.", "9999-99-99T99:99:99Z"]) expect(localiseTimes(text, null)).toBe(text);
    expect(splitTimes(`${START} a ${START}`)).toEqual([new Date(START), " a ", new Date(START)]);
  });
});
