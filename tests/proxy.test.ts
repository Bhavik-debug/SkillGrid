import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contentSecurityPolicy } from "@/lib/server/csp";
import { proxy } from "@/proxy";

const get = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`http://localhost:3000${path}`, { headers }));
const UUID = /^[0-9a-f-]{36}$/;
afterEach(() => vi.restoreAllMocks());

describe("proxy", () => {
  it.each(["/", "/dashboard", "/api/v1/health", "/api/auth/session", "/no-such-page"])("gives %s a request id, and passes the same one on", (path) => {
    const res = get(path);
    const id = res.headers.get("x-request-id");
    expect(id).toMatch(UUID);
    expect(res.headers.get("x-middleware-request-x-request-id")).toBe(id);
    expect(get(path).headers.get("x-request-id")).not.toBe(id);
  });

  it("keeps an id it was given, unless it isn't one", () => {
    expect(get("/", { "x-request-id": "edge-12345678" }).headers.get("x-request-id")).toBe("edge-12345678");
    for (const bad of ["x", "a b c d e f g h", "<script>alert(1)</script>", "y".repeat(65)]) {
      expect(get("/", { "x-request-id": bad }).headers.get("x-request-id"), bad).toMatch(UUID);
    }
  });

  it("logs page requests with that id, without the query string", () => {
    vi.stubEnv("LOG_LEVEL", "info");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const id = get("/dashboard?secret=1").headers.get("x-request-id");
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ msg: "page request", requestId: id, path: "/dashboard" });
    vi.unstubAllEnvs();
  });

  it("sends a policy with pages, but not with API responses", () => {
    expect(get("/").headers.get("content-security-policy")).toContain("'nonce-");
    expect(get("/api/v1/health").headers.get("content-security-policy")).toBeNull();
  });
});

describe("content security policy", () => {
  const scripts = (dev: boolean) => contentSecurityPolicy("abc", { dev, https: true }).split("; ").find((d) => d.startsWith("script-src"));
  it("allows eval in development only, and never inline scripts", () => {
    expect(scripts(false)).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(scripts(true)).toContain("'unsafe-eval'");
    expect(scripts(true)).not.toContain("'unsafe-inline'");
  });
});
