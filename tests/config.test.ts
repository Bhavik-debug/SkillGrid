import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allowedEmailDomains, checkConfig, demoLoginEnabled, integrations, isEmailAllowed, orgName, orgShortName, resumeStorageDir } from "@/lib/config";
import { contentSecurityPolicy } from "@/lib/server/csp";

beforeEach(() => {
  for (const k of ["ORG_NAME", "ORG_SHORT_NAME", "ALLOWED_EMAIL_DOMAINS", "ALLOWED_EMAIL_DOMAIN", "DEMO_LOGIN", "RESUME_STORAGE_DIR", "BLOB_READ_WRITE_TOKEN", "GITHUB_CLIENT_ID", "AUTH_URL"]) {
    vi.stubEnv(k, "");
  }
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost/db");
  vi.stubEnv("AUTH_SECRET", "x".repeat(32));
});
afterEach(() => vi.unstubAllEnvs());

describe("sign-in domains", () => {
  it("allows anyone when none are set", () => {
    expect(isEmailAllowed("a@gmail.com")).toBe(true);
  });
  it("matches the whole domain, not a suffix", () => {
    vi.stubEnv("ALLOWED_EMAIL_DOMAINS", " thapar.edu, @Example.ORG ");
    expect(allowedEmailDomains()).toEqual(["thapar.edu", "example.org"]);
    expect(isEmailAllowed("A@THAPAR.EDU")).toBe(true);
    for (const bad of ["a@evilthapar.edu", "a@thapar.edu.evil.test", "a@sub.thapar.edu", "thapar.edu", "", null]) {
      expect(isEmailAllowed(bad), String(bad)).toBe(false);
    }
  });
  it("still reads the older single-value variable", () => {
    vi.stubEnv("ALLOWED_EMAIL_DOMAIN", "thapar.edu");
    expect(allowedEmailDomains()).toEqual(["thapar.edu"]);
  });
});

describe("organisation", () => {
  it("has a default and can be changed", () => {
    expect(orgShortName()).toBe("Thapar");
    vi.stubEnv("ORG_NAME", "Example College");
    expect([orgName(), orgShortName()]).toEqual(["Example College", "Example College"]);
  });
});

describe("demo login", () => {
  it("can never be on in production", () => {
    vi.stubEnv("DEMO_LOGIN", "true");
    vi.stubEnv("NODE_ENV", "development");
    expect(demoLoginEnabled()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(demoLoginEnabled()).toBe(false);
    expect(checkConfig().errors).toContain("DEMO_LOGIN must not be set in production.");
  });
  it("is off unless asked for exactly", () => {
    vi.stubEnv("DEMO_LOGIN", "1");
    expect(demoLoginEnabled()).toBe(false);
  });
});

describe("checkConfig", () => {
  it("passes with the two required values, listing what is off", () => {
    const { errors, disabled } = checkConfig();
    expect(errors).toEqual([]);
    expect(disabled.map((d) => d.name)).toContain("github");
  });
  it("names each missing or malformed value without printing it", () => {
    vi.stubEnv("DATABASE_URL", "mysql://root:hunter2@x/y");
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    vi.stubEnv("AUTH_URL", "not a url");
    const { errors } = checkConfig();
    expect(errors).toHaveLength(3);
    expect(errors.join()).not.toContain("hunter2");
  });
  it("refuses a silent disk fallback for resumes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(resumeStorageDir()).toBeNull();
    expect(integrations().resumeStorage).toBe(false);
  });
});

describe("contentSecurityPolicy", () => {
  it("allows scripts only by nonce in production", () => {
    const csp = contentSecurityPolicy("abc", { dev: false, https: true });
    const scripts = csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(scripts).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });
});
