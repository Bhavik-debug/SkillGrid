import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signInAsDemo } from "@/app/demo/actions";
import { prisma } from "@/lib/prisma";

import { createUser, resetDb } from "./helpers";

const jar = vi.hoisted(() => ({ set: [] as { name: string; value: string; opts: Record<string, unknown> }[], proto: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: (name: string, value: string, opts: Record<string, unknown>) => jar.set.push({ name, value, opts }) }),
  headers: async () => new Headers(jar.proto ? { "x-forwarded-proto": jar.proto } : {}),
}));

async function demoUser(data: { suspendedAt?: Date } = {}) {
  const user = await createUser({ onboarded: true });
  await prisma.user.update({ where: { id: user.id }, data: { isDemo: true, ...data } });
  return user;
}

describe("demo sign-in", () => {
  beforeEach(async () => {
    await resetDb();
    jar.set.length = 0;
    jar.proto = null;
    vi.stubEnv("DEMO_LOGIN", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const refused = async (email: string) => {
    await expect(signInAsDemo(email)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(jar.set).toEqual([]);
    expect(await prisma.session.count()).toBe(0);
  };

  it("creates an ordinary session for a demo account", async () => {
    const user = await demoUser();
    await expect(signInAsDemo(user.email)).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    const session = await prisma.session.findFirstOrThrow();
    expect(session.userId).toBe(user.id);
    expect(jar.set).toHaveLength(1);
    expect(jar.set[0]).toMatchObject({ name: "authjs.session-token", value: session.sessionToken, opts: { httpOnly: true, sameSite: "lax" } });
  });

  it("uses the secure cookie behind https", async () => {
    jar.proto = "https";
    await expect(signInAsDemo((await demoUser()).email)).rejects.toThrow("NEXT_REDIRECT");
    expect(jar.set[0]).toMatchObject({ name: "__Secure-authjs.session-token", opts: { secure: true } });
  });

  it("is refused in production, even with DEMO_LOGIN set", async () => {
    const { email } = await demoUser();
    vi.stubEnv("NODE_ENV", "production");
    await refused(email);
  });

  it("is refused when DEMO_LOGIN is off", async () => {
    const { email } = await demoUser();
    vi.stubEnv("DEMO_LOGIN", "");
    await refused(email);
  });

  it("is refused for real, suspended and unknown accounts", async () => {
    await refused((await createUser({ onboarded: true })).email);
    await refused((await demoUser({ suspendedAt: new Date() })).email);
    await refused("nobody@demo.skillgrid.local");
  });
});
