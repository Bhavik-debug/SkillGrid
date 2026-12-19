import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as callback } from "@/app/api/github/callback/route";
import { GET as start } from "@/app/api/github/start/route";
import {
  GithubGoneError,
  HttpGithubClient,
  connectGithub,
  disconnectGithub,
  getGithubStatus,
  queueStaleGithubSyncs,
  rateLimitWaitMs,
  requestGithubSync,
  syncGithub,
  type GithubClient,
} from "@/lib/github";
import { PermanentJobError, RetryAfterError } from "@/lib/jobs/core";
import { prisma } from "@/lib/prisma";
import { explainUserScores } from "@/lib/skill-score";
import { createUser, resetDb, signInAs } from "./helpers";

// GitHub itself is faked here: these prove our side of the contract, not a live connection.

const ORIGIN = "http://localhost:3000";
beforeEach(async () => {
  await resetDb();
  signInAs(null);
  vi.stubEnv("GITHUB_CLIENT_ID", "client-id");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "client-secret");
  vi.stubEnv("AUTH_URL", ORIGIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => prisma.$disconnect());

const now = new Date().toISOString();
function fake(over: Partial<GithubClient> = {}): GithubClient {
  return {
    listRepos: async () => ({ etag: '"v1"', repos: [{ name: "web", pushedAt: now, topics: ["react"] }, { name: "api", pushedAt: now, topics: [] }] }),
    languages: async (_u, repo): Promise<Record<string, number>> => (repo === "web" ? { TypeScript: 9000, CSS: 500 } : { Python: 4000 }),
    ...over,
  };
}
const run = { attempt: 1, maxAttempts: 5 };

async function connected(login = "octo", id = "1") {
  const u = await createUser({ onboarded: true });
  await connectGithub(u.id, { id, login });
  return u;
}

describe("sync", () => {
  it("turns repositories into verified skills with per-repository provenance", async () => {
    const u = await connected();
    expect(await getGithubStatus(u.id)).toMatchObject({ username: "octo", status: "PENDING" });
    await syncGithub(u.id, run, fake());
    expect(await getGithubStatus(u.id)).toMatchObject({ status: "OK", repoCount: 2, demo: false, error: null });

    const x = await explainUserScores(u.id);
    expect(x.skills.find((s) => s.slug === "typescript")).toMatchObject({ status: "verified" });
    const rows = await prisma.skillEvidence.findMany({ where: { userId: u.id, supersededAt: null, skill: { slug: "typescript" } } });
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceRef).toContain("web");
  });

  it("doesn't rewrite evidence when GitHub says nothing changed", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake());
    const before = await prisma.evidenceRecord.findFirstOrThrow({ where: { userId: u.id } });
    let sent: string | null = "unset";
    expect(await syncGithub(u.id, run, fake({ listRepos: async (_u, etag) => ((sent = etag), null) }))).toBe("unchanged");
    expect(sent).toBe('"v1"');
    expect((await prisma.evidenceRecord.findFirstOrThrow({ where: { userId: u.id } })).id).toBe(before.id);
  });

  it("drops a skill whose repository is gone, keeping the old ledger row as history", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake());
    await syncGithub(u.id, run, fake({ listRepos: async () => ({ etag: null, repos: [{ name: "web", pushedAt: now, topics: [] }] }) }));
    expect((await explainUserScores(u.id)).skills.map((s) => s.slug)).not.toContain("python");
    const old = await prisma.skillEvidence.findMany({ where: { userId: u.id, skill: { slug: "python" } } });
    expect(old.map((r) => r.supersededAt !== null)).toEqual([true]);
  });

  it("says why when the account is gone, and doesn't retry", async () => {
    const u = await connected();
    const client = fake({ listRepos: async () => { throw new GithubGoneError("404"); } });
    await expect(syncGithub(u.id, run, client)).rejects.toBeInstanceOf(PermanentJobError);
    expect(await getGithubStatus(u.id)).toMatchObject({ status: "FAILED", error: expect.stringContaining("no account called octo") });
  });

  it("waits out a rate limit without failing, even when it hits mid-scan", async () => {
    const u = await connected();
    const client = fake({ languages: async () => { throw new RetryAfterError("limited", 5000); } });
    await expect(syncGithub(u.id, run, client)).rejects.toBeInstanceOf(RetryAfterError);
    expect(await getGithubStatus(u.id)).toMatchObject({ status: "PENDING", error: expect.stringContaining("run again on its own") });
    expect(await prisma.evidenceRecord.count({ where: { userId: u.id } })).toBe(0);
  });

  it("survives one unreadable repository", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake({ languages: async (_u, repo) => { if (repo === "web") throw new Error("500"); return { Python: 100 }; } }));
    expect((await explainUserScores(u.id)).skills.map((s) => s.slug)).toEqual(expect.arrayContaining(["python", "react"]));
  });

  it("writes nothing when the user disconnects during the scan", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake({ languages: async () => { await disconnectGithub(u.id); return { Python: 100 }; } }));
    expect(await prisma.evidenceRecord.count({ where: { userId: u.id } })).toBe(0);
    expect(await getGithubStatus(u.id)).toBeNull();
  });

  it("queues accounts that are a week old, but never demo or suspended ones", async () => {
    const old = new Date(Date.now() - 8 * 86_400_000);
    const [a, b, c, d] = [await connected("a", "1"), await connected("b", "2"), await connected("c", "3"), await connected("d", "4")];
    await prisma.job.deleteMany();
    await prisma.githubConnection.updateMany({ data: { status: "OK", lastSyncedAt: old } });
    await prisma.githubConnection.update({ where: { userId: b.id }, data: { lastSyncedAt: new Date() } });
    await prisma.user.update({ where: { id: c.id }, data: { isDemo: true } });
    await prisma.user.update({ where: { id: d.id }, data: { suspendedAt: new Date() } });
    expect(await queueStaleGithubSyncs()).toBe(1);
    expect((await prisma.job.findMany()).map((j) => (j.payload as { userId: string }).userId)).toEqual([a.id]);
  });
});

describe("connection", () => {
  it("one GitHub account belongs to one profile, also when two people connect it at once", async () => {
    const [a, b] = [await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const results = await Promise.allSettled([a, b].map((u) => connectGithub(u.id, { id: "7", login: "shared" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { reason: "account_taken" } });
  });

  it("switching accounts discards the old account's evidence", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake());
    await connectGithub(u.id, { id: "2", login: "other" });
    expect(await prisma.evidenceRecord.count({ where: { userId: u.id } })).toBe(0);
  });

  it("disconnecting removes evidence and points; syncing without a connection is refused", async () => {
    const u = await connected();
    await syncGithub(u.id, run, fake());
    await disconnectGithub(u.id);
    expect((await explainUserScores(u.id)).skills).toEqual([]);
    await expect(requestGithubSync(u.id)).rejects.toThrow(/Connect a GitHub account/);
  });
});

describe("OAuth routes", () => {
  const go = (path: string, cookie?: string) => new NextRequest(new URL(path, ORIGIN), cookie ? { headers: { cookie } } : {});
  const githubSays = (login: string) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) =>
      String(url).includes("access_token") ? Response.json({ access_token: "gho_secret" }) : Response.json({ id: 42, login }),
    ));

  async function begin(returnTo = "/profile") {
    const res = await start(go(`/api/github/start?returnTo=${encodeURIComponent(returnTo)}`));
    const to = new URL(res.headers.get("location")!);
    return { res, to, cookie: res.headers.get("set-cookie")!.split(";")[0], state: to.searchParams.get("state")! };
  }

  it("asks for no scopes, with state and PKCE in an httpOnly cookie", async () => {
    signInAs(await createUser({ onboarded: true }));
    const { res, to } = await begin();
    expect(to.origin + to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(to.searchParams.get("scope")).toBeNull();
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  });

  it("connects the account GitHub names and stores no token", async () => {
    const u = await createUser({ onboarded: true });
    signInAs(u);
    githubSays("real-owner");
    const { cookie, state } = await begin("/dashboard");
    const res = await callback(go(`/api/github/callback?code=abc&state=${state}`, cookie));
    expect(res.headers.get("location")).toBe(`${ORIGIN}/dashboard?github=connected`);
    const conn = await prisma.githubConnection.findUniqueOrThrow({ where: { userId: u.id } });
    expect(conn).toMatchObject({ username: "real-owner", githubId: "42", status: "PENDING" });
    expect(JSON.stringify([conn, await prisma.job.findMany()])).not.toContain("gho_secret");
  });

  it("rejects a callback with a missing, wrong or foreign state", async () => {
    const u = await createUser({ onboarded: true });
    signInAs(u);
    githubSays("attacker");
    const { cookie, state } = await begin();
    for (const req of [go("/api/github/callback?code=abc", cookie), go("/api/github/callback?code=abc&state=nope", cookie), go(`/api/github/callback?code=abc&state=${state}`)]) {
      expect((await callback(req)).headers.get("location")).toContain("reason=state_mismatch");
    }
    expect(await prisma.githubConnection.count()).toBe(0);
  });

  it("only ever returns to a known page", async () => {
    signInAs(await createUser({ onboarded: true }));
    githubSays("x");
    for (const evil of ["https://evil.test", "//evil.test", "/\\evil.test", "/admin", "javascript:alert(1)"]) {
      const { cookie, state } = await begin(evil);
      const to = new URL((await callback(go(`/api/github/callback?code=a&state=${state}`, cookie))).headers.get("location")!);
      expect(to.origin + to.pathname, evil).toBe(`${ORIGIN}/profile`);
    }
  });

  it("explains when it isn't configured or the user says no", async () => {
    signInAs(await createUser({ onboarded: true }));
    const { cookie, state } = await begin();
    expect((await callback(go(`/api/github/callback?error=access_denied&state=${state}`, cookie))).headers.get("location")).toContain("reason=denied");
    vi.stubEnv("GITHUB_CLIENT_ID", "");
    expect((await start(go("/api/github/start"))).headers.get("location")).toBe(`${ORIGIN}/profile?github=error&reason=not_configured`);
  });

  it("sends signed-out visitors home", async () => {
    expect((await start(go("/api/github/start"))).headers.get("location")).toBe(`${ORIGIN}/`);
    expect((await callback(go("/api/github/callback?code=a&state=b"))).headers.get("location")).toBe(`${ORIGIN}/`);
  });
});

describe("HttpGithubClient", () => {
  it("skips forks, sends the etag and reads the next one", async () => {
    const calls: RequestInit[] = [];
    const client = new HttpGithubClient((async (_u: string, init: RequestInit) => {
      calls.push(init);
      return Response.json([{ name: "mine", fork: false, pushed_at: now }, { name: "theirs", fork: true, pushed_at: now }], { headers: { etag: '"n"' } });
    }) as unknown as typeof fetch);
    expect(await client.listRepos("octo", '"o"')).toEqual({ repos: [{ name: "mine", pushedAt: now, topics: [] }], etag: '"n"' });
    expect(calls[0].headers).toMatchObject({ "If-None-Match": '"o"' });
  });
  it("reads GitHub's rate limit headers", () => {
    expect(rateLimitWaitMs(new Headers({ "retry-after": "30" }), 0)).toBe(30_000);
    expect(rateLimitWaitMs(new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "100" }), 40_000)).toBe(60_000);
    expect(rateLimitWaitMs(new Headers(), 0)).toBeNull();
  });
});
