import { expect, test } from "@playwright/test";

import { db, signedInPage } from "./helpers";

// Against the production build (`next start`).
test.afterAll(() => db.$disconnect());

test("every kind of response carries exactly one request id", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Ivy Ident", { onboarded: true });
  const send = (path: string, headers: Record<string, string> = {}) => page.request.get(path, { headers, maxRedirects: 0 });
  // Pages, a redirect, not-found pages, API successes and API errors.
  const paths = ["/", "/dashboard", "/onboarding", "/no-such-page", "/admin/users", "/api/v1/health", "/api/v1/notifications", "/api/v1/admin/users", "/api/v1/no-such"];
  const seen = new Set<string>();
  const statuses: Record<string, number> = {};
  for (const path of paths) {
    const res = await send(path);
    statuses[path] = res.status();
    const ids = res.headersArray().filter((h) => h.name.toLowerCase() === "x-request-id");
    expect(ids, path).toHaveLength(1);
    expect(ids[0].value, path).toMatch(/^[\w-]{8,}$/);
    seen.add(ids[0].value);
  }
  expect(statuses).toMatchObject({ "/dashboard": 200, "/no-such-page": 404, "/api/v1/health": 200, "/api/v1/admin/users": 403, "/api/v1/no-such": 404 });
  expect(seen.size).toBe(paths.length);

  // A caller's own id is used throughout, including in the error body. One that could break a log line isn't.
  const mine = await send("/api/v1/admin/users", { "x-request-id": "trace-12345678" });
  expect(mine.headers()["x-request-id"]).toBe("trace-12345678");
  expect((await mine.json()).error.requestId).toBe("trace-12345678");
  expect((await send("/dashboard", { "x-request-id": "not a valid id" })).headers()["x-request-id"]).not.toContain(" ");
});

test("the production policy allows no eval and no inline scripts, on any page", async ({ browser }) => {
  const { page } = await signedInPage(browser, "Cass Policy", { admin: true, onboarded: true });
  const nonces = new Set<string>();
  const paths = ["/", "/dashboard", "/hackathons", "/profile/edit", "/notifications", "/admin/operations", "/no-such-page"];
  for (const path of paths) {
    const csp = (await page.request.get(path)).headers()["content-security-policy"];
    expect(csp, path).not.toContain("unsafe-eval");
    const scripts = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src "))!;
    expect(scripts, path).not.toContain("unsafe-inline");
    nonces.add(/'nonce-([^']+)'/.exec(scripts)![1]);
  }
  expect(nonces.size).toBe(paths.length);

  // And the browser enforces it: an injected inline handler doesn't run.
  await page.goto("/dashboard");
  const ran = await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", "<img src='data:,x' onerror='window.__injected = true'>");
    return new Promise((done) => setTimeout(() => done((window as unknown as { __injected?: boolean }).__injected ?? false), 500));
  });
  expect(ran).toBe(false);
});
