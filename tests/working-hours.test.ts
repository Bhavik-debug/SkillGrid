import { describe, expect, it } from "vitest";

import { hoursOverlap, scheduleOverlap } from "@/lib/team-formation-core";
import { utcOffsetHours, workingHoursUtc } from "@/lib/working-hours";

const WINTER = new Date("2026-12-01T00:00:00Z");

describe("workingHoursUtc", () => {
  it("shifts local hours to UTC, wrapping at midnight", () => {
    expect(workingHoursUtc(["MORNING"], "UTC", WINTER)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(workingHoursUtc(["NIGHT"], "Asia/Kolkata", WINTER)).toEqual([18, 19, 20, 21, 22, 23]);
    expect(workingHoursUtc(["EVENING"], "America/New_York", WINTER)).toEqual([0, 1, 2, 3, 4, 23]);
  });
  it("knows half-hour zones and daylight saving", () => {
    expect(utcOffsetHours("Asia/Kolkata", WINTER)).toBe(5.5);
    expect(utcOffsetHours("America/New_York", WINTER)).toBe(-5);
    expect(utcOffsetHours("America/New_York", new Date("2026-07-01T00:00:00Z"))).toBe(-4);
  });
  it("is unknown, not never, without hours or a usable zone", () => {
    expect(workingHoursUtc([], "UTC")).toBeNull();
    expect(workingHoursUtc(["MORNING"], null)).toBeNull();
    expect(workingHoursUtc(["MORNING"], "Mars/Olympus")).toBeNull();
  });
});

describe("scheduleOverlap", () => {
  const person = (availability: "WEEKDAYS" | "WEEKENDS", hours: number[] | null) => ({ availability, hours });
  it("halves at most for different hours and is zero for different days", () => {
    expect(hoursOverlap([1, 2], [2, 3])).toBe(0.5);
    expect(hoursOverlap(null, [2, 3])).toBeNull();
    expect(scheduleOverlap(person("WEEKDAYS", [1, 2]), person("WEEKDAYS", [1, 2]))).toBe(1);
    expect(scheduleOverlap(person("WEEKDAYS", [1, 2]), person("WEEKDAYS", [3, 4]))).toBe(0.5);
    expect(scheduleOverlap(person("WEEKDAYS", [1, 2]), person("WEEKDAYS", null))).toBe(1);
    expect(scheduleOverlap(person("WEEKDAYS", [1, 2]), person("WEEKENDS", [1, 2]))).toBe(0);
  });
});
