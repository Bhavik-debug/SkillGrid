import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { createUser, resetDb, signInAs } from "./helpers";

// Every handler under app/api/v1, found on disk, so a new route can't be
// added without meeting these rules.

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const modules = import.meta.glob("/app/api/v1/**/route.ts") as Record<string, () => Promise<Record<string, Handler>>>;
const ORIGIN = "http://localhost:3000";
const PUBLIC = ["/health", "/ready", "/openapi.json"];
const JUNK = "nope";

type Endpoint = { method: string; path: string; params: Record<string, string>; call: (init?: { body?: string; headers?: Record<string, string> }) => Promise<Response> };
const endpoints: Endpoint[] = [];

beforeAll(async () => {
  for (const [file, load] of Object.entries(modules)) {
    const mod = await load();
    const path = file.replace(/^.*\/app\/api\/v1/, "").replace(/\/route\.ts$/, "");
    const params = Object.fromEntries([...path.matchAll(/\[(\w+)\]/g)].map((m) => [m[1], m[1] === "action" ? "accept" : JUNK]));
    const url = `${ORIGIN}/api/v1${path.replace(/\[(\w+)\]/g, (_, k: string) => params[k])}`;
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      const handler = mod[method];
      if (!handler) continue;
      endpoints.push({
        method,
        path,
        params,
        call: (init = {}) =>
          handler(new NextRequest(url, { method, headers: { origin: ORIGIN, ...init.headers }, ...(init.body === undefined ? {} : { body: init.body }) }), { params: Promise.resolve(params) }),
      });
    }
  }
});
beforeEach(async () => {
  await resetDb();
  signInAs(null);
});
afterAll(() => prisma.$disconnect());

const label = (e: Endpoint) => `${e.method} ${e.path}`;
const guarded = () => endpoints.filter((e) => !PUBLIC.includes(e.path));
const json = { "content-type": "application/json" };

describe("every /api/v1 endpoint", () => {
  it("is found", () => {
    expect(endpoints.length).toBeGreaterThanOrEqual(45);
  });

  it("refuses signed-out callers with 401 and the error envelope", async () => {
    for (const e of guarded()) {
      const res = await e.call({ headers: json, body: e.method === "GET" ? undefined : "{}" });
      expect(res.status, label(e)).toBe(401);
      expect((await res.json()).error, label(e)).toMatchObject({ code: "UNAUTHENTICATED", requestId: expect.any(String) });
    }
  });

  it("refuses ordinary members on every admin endpoint", async () => {
    signInAs(await createUser({ onboarded: true }));
    const admin = guarded().filter((e) => e.path.startsWith("/admin"));
    expect(admin.length).toBeGreaterThanOrEqual(8);
    for (const e of admin) {
      const res = await e.call({ headers: json, body: e.method === "GET" ? undefined : "{}" });
      expect(res.status, label(e)).toBe(403);
    }
  });

  it("refuses cross-site writes", async () => {
    signInAs(await createUser({ onboarded: true }));
    for (const e of guarded().filter((x) => x.method !== "GET")) {
      const res = await e.call({ headers: { ...json, origin: "https://evil.test" }, body: "{}" });
      expect(res.status, label(e)).toBe(403);
    }
  });

  it("answers bad input with a 4xx, never a 500", async () => {
    // A new admin per endpoint, so the write limit of 30 a minute doesn't hide anything.
    await createUser({ admin: true, onboarded: true });
    for (const e of guarded()) {
      const admin = await createUser({ onboarded: true });
      await prisma.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
      signInAs(admin);
      const bodies = e.method === "GET" ? [undefined] : ["{not json", "[]", "null", '{"name":"a\\u0000b"}', '{"a":{"$gt":""}}', `{"x":"${"y".repeat(70_000)}"}`];
      for (const body of bodies) {
        const res = await e.call({ headers: json, body });
        expect(res.status, `${label(e)} with ${body?.slice(0, 20)}`).toBeLessThan(500);
      }
      if (e.method !== "GET") expect((await e.call({ headers: { "content-type": "text/plain" }, body: "x" })).status, label(e)).toBeLessThan(500);
    }
  });

  it("survives malformed path segments", async () => {
    signInAs(await createUser({ onboarded: true }));
    for (const e of guarded().filter((x) => Object.keys(x.params).length > 0 && !x.path.startsWith("/admin"))) {
      const key = `/app/api/v1${e.path}/route.ts`;
      const handler = (await modules[key]())[e.method];
      for (const bad of ["%", "%E0%A4%A", "../../x", "\u0000", "a".repeat(500)]) {
        const params = Object.fromEntries(Object.keys(e.params).map((k) => [k, bad]));
        const res = await handler(
          new NextRequest(`${ORIGIN}/api/v1/x`, { method: e.method, headers: { origin: ORIGIN, ...json }, ...(e.method === "GET" ? {} : { body: "{}" }) }),
          { params: Promise.resolve(params) },
        );
        expect(res.status, `${label(e)} ${JSON.stringify(bad.slice(0, 10))}`).toBeLessThan(500);
      }
    }
  });

  it("never puts an email address in a response to another member", async () => {
    const other = await createUser({ onboarded: true });
    signInAs(await createUser({ onboarded: true }));
    for (const e of guarded().filter((x) => x.method === "GET" && !x.path.startsWith("/admin"))) {
      const key = `/app/api/v1${e.path}/route.ts`;
      const params = Object.fromEntries(Object.keys(e.params).map((k) => [k, other.id]));
      const res = await (await modules[key]()).GET(new NextRequest(`${ORIGIN}/api/v1/x`), { params: Promise.resolve(params) });
      expect(await res.text(), label(e)).not.toContain(other.email);
    }
  });
});
