import { describe, expect, it } from "vitest";

import { profilePatch } from "@/lib/schemas/domain";
import { TIME_ZONES, canonicalTimeZone, searchTimeZones, timeZoneOptions } from "@/lib/time-zones";

describe("time zones", () => {
  it("lists current names only, sorted, without duplicates", () => {
    for (const old of ["Asia/Calcutta", "Asia/Saigon", "Asia/Katmandu", "Europe/Kiev"]) expect(TIME_ZONES).not.toContain(old);
    for (const now of ["UTC", "Asia/Kolkata", "Asia/Ho_Chi_Minh", "Asia/Kathmandu", "Europe/Kyiv"]) expect(TIME_ZONES).toContain(now);
    expect(new Set(TIME_ZONES).size).toBe(TIME_ZONES.length);
    expect(TIME_ZONES.slice(1)).toEqual(TIME_ZONES.slice(1).toSorted());
    for (const z of TIME_ZONES) expect(() => new Intl.DateTimeFormat("en", { timeZone: z }), z).not.toThrow();
  });

  it("turns old names, other cases and links into the current name", () => {
    expect(canonicalTimeZone("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(canonicalTimeZone(" asia/kolkata ")).toBe("Asia/Kolkata");
    expect(canonicalTimeZone("US/Eastern")).toBe("America/New_York");
    expect(canonicalTimeZone("GMT")).toBe("UTC");
    for (const bad of ["Mars/Olympus", "", "+05:30"]) expect(canonicalTimeZone(bad), bad).toBeNull();
  });

  it("is applied when a profile is saved", () => {
    expect(profilePatch.parse({ timeZone: "Asia/Saigon" })).toEqual({ timeZone: "Asia/Ho_Chi_Minh" });
    expect(profilePatch.parse({ timeZone: null })).toEqual({ timeZone: null });
    expect(profilePatch.safeParse({ timeZone: "Mars/X" }).error?.issues[0].message).toBe("Pick a time zone from the list.");
  });

  it("searches by city, old city name, spoken name and offset", () => {
    const options = timeZoneOptions(new Date("2026-12-17T00:00:00Z"));
    const ids = (q: string) => searchTimeZones(options, q).map((o) => o.id);
    expect(ids("kolk")).toEqual(["Asia/Kolkata"]);
    expect(ids("calcutta")).toEqual(["Asia/Kolkata"]);
    expect(ids("india standard")).toContain("Asia/Kolkata");
    expect(ids("new york")).toEqual(["America/New_York"]);
    expect(ids("utc+5:45")).toEqual(["Asia/Kathmandu"]);
    expect(ids("nowhere")).toEqual([]);
    expect(options.find((o) => o.id === "Asia/Kolkata")!.offset).toBe("UTC+5:30");
    expect(options.find((o) => o.id === "Asia/Tokyo")!.offset).toBe("UTC+9");
  });
});
