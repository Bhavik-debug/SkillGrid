import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

// A layout's check doesn't protect its pages (see lib/server/page.ts), so each
// page must make its own, before it reads anything.
describe("every page checks who is asking", () => {
  const pages = (dir: string) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => /(^|[\\/])page\.tsx$/.test(f))
      .map((f) => `${dir}/${f.replaceAll("\\", "/")}`);
  const members = pages("app/(protected)");
  const admins = pages("app/admin");

  it("finds the pages", () => {
    expect(members.length).toBeGreaterThan(10);
    expect(admins.length).toBeGreaterThan(4);
  });

  it.each([...members.map((f) => [f, "pageUser"]), ...admins.map((f) => [f, "pageAdmin"])])("%s calls %s()", (file, guard) => {
    const body = readFileSync(file, "utf8").split("export default async function")[1] ?? "";
    const firstAwait = /await\s+([\w.]+)/.exec(body)?.[1];
    expect(firstAwait).toBe(guard);
  });
});
