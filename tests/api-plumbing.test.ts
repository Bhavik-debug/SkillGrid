import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { isSameOrigin, parseBody, parseQuery } from "@/lib/server/http";
import { ruleError } from "@/lib/server/errors";
import { decodeCursor, encodeCursor, pageOf } from "@/lib/server/pagination";
import { id, listOf, slug, weightedSkill } from "@/lib/server/schemas";

const req = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new NextRequest(new URL(url, "http://localhost:3000"), init);

describe("isSameOrigin (CSRF)", () => {
  const origins = ["http://localhost:3000"];
  it("lets safe methods through regardless of origin", () => {
    expect(isSameOrigin(req("/x", { headers: { origin: "https://evil.test" } }), origins)).toBe(true);
  });
  it("blocks a cross-site POST and allows a same-origin one", () => {
    expect(isSameOrigin(req("/x", { method: "POST", headers: { origin: "https://evil.test" } }), origins)).toBe(false);
    expect(isSameOrigin(req("/x", { method: "POST", headers: { origin: "http://localhost:3000" } }), origins)).toBe(true);
  });
  it("uses Sec-Fetch-Site when Origin is absent, and allows non-browser clients", () => {
    expect(isSameOrigin(req("/x", { method: "DELETE", headers: { "sec-fetch-site": "cross-site" } }), origins)).toBe(false);
    expect(isSameOrigin(req("/x", { method: "DELETE", headers: { "sec-fetch-site": "same-origin" } }), origins)).toBe(true);
    expect(isSameOrigin(req("/x", { method: "PUT" }), origins)).toBe(true);
  });
});

describe("parseQuery / parseBody", () => {
  it("collects repeated keys and reports zod issues as 422", () => {
    const schema = z.object({ skill: listOf(slug, 3), n: z.coerce.number().int().max(5) });
    expect(parseQuery(req("/x?skill=react&skill=go,rust&n=2"), schema)).toEqual({ skill: ["react", "go", "rust"], n: 2 });
    expect(() => parseQuery(req("/x?n=9"), schema)).toThrow(expect.objectContaining({ code: "VALIDATION_FAILED", status: 422 }));
    expect(() => parseQuery(req("/x?skill=a,b,c,d"), schema)).toThrow(expect.objectContaining({ status: 422 }));
  });

  it("requires JSON, rejects malformed or oversized bodies", async () => {
    const schema = z.object({ userId: id });
    const post = (body: string, type = "application/json") => req("/x", { method: "POST", headers: { "content-type": type }, body });
    await expect(parseBody(post('{"userId":"abc"}'), schema)).resolves.toEqual({ userId: "abc" });
    await expect(parseBody(post("{nope"), schema)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(parseBody(post("x=1", "text/plain"), schema)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(parseBody(post(JSON.stringify({ userId: "a".repeat(70_000) })), schema)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(parseBody(post('{"userId":"../../etc"}'), schema)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

describe("schemas", () => {
  it("parses slug:weight requirement specs", () => {
    expect(weightedSkill.parse("react:3")).toEqual({ slug: "react", weight: 3 });
    expect(weightedSkill.parse("PostgreSQL")).toEqual({ slug: "postgresql", weight: undefined });
    expect(weightedSkill.safeParse("react:9").success).toBe(false);
    expect(weightedSkill.safeParse("drop table;").success).toBe(false);
  });
});

describe("ruleError", () => {
  it("maps rule failures to 403 / 404 / 409", () => {
    expect(ruleError("Only the team lead can invite people.").status).toBe(403);
    expect(ruleError("That team no longer exists.").status).toBe(404);
    expect(ruleError("This team is full.").status).toBe(409);
    expect(ruleError("There is already a pending invite for that person.").status).toBe(409);
  });
});

describe("keyset cursors", () => {
  it("round-trips and pages", () => {
    const rows = [3, 2, 1].map((n) => ({ id: `id${n}`, createdAt: new Date(n * 1000) }));
    const { items, nextCursor } = pageOf(rows, 2);
    expect(items).toHaveLength(2);
    expect(decodeCursor(nextCursor)).toEqual({ id: "id2", createdAt: new Date(2000) });
    expect(pageOf(rows, 3).nextCursor).toBeNull();
    expect(encodeCursor(rows[0])).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it("rejects tampered cursors with a 400", () => {
    expect(() => decodeCursor("not-base64-json")).toThrow(expect.objectContaining({ status: 400 }));
    expect(decodeCursor(undefined)).toBeNull();
  });
});
