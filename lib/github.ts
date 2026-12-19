// GitHub evidence: the connection, the sync job, and disconnecting.
//
// "github.sync" lists the account's own public, non-fork repositories, reads
// their languages and topics, and stores one GITHUB EvidenceRecord naming the
// repositories behind every skill. It authenticates as the OAuth app
// (client id and secret), which raises the rate limit and needs no user token.

import type { Prisma } from "@prisma/client";

import { GithubOAuthError, githubApiUrl, type GithubIdentity } from "@/lib/github-oauth";
import {
  GITHUB_EXTRACTOR_VERSION,
  IGNORED_LANGUAGES,
  githubSkillsFromRepos,
  recentRepos,
  type GithubSkill,
  type RepoLanguageBytes,
} from "@/lib/github-skills";
import { PermanentJobError, RetryAfterError } from "@/lib/jobs/core";
import type { JobRun } from "@/lib/jobs/handlers";
import { enqueue } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";
import { conflict, notFound } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { currentContext, shortRef } from "@/lib/server/request-context";
import { getCatalog, isUniqueViolation, resolveGithubLanguage } from "@/lib/skill-catalog";
import { findInCatalog } from "@/lib/skill-catalog-core";
import { recomputeUserScoresSafely } from "@/lib/skill-score";

/** EvidenceRecord.payload for source GITHUB. v1 and v2 are still read by lib/skill-grid.ts. */
export type GithubEvidencePayload = {
  version: 3;
  username: string;
  verified: true;
  extractorVersion: string;
  syncedAt: string;
  reposScanned: number;
  skills: GithubSkill[];
  /** Synthetic evidence of a seeded demo account. Shown as such everywhere. */
  demo?: true;
};

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

export type GithubRepo = { name: string; pushedAt: string; topics: string[] };

/** What the sync needs from GitHub. Tests pass a fake. */
export interface GithubClient {
  /** null when the list hasn't changed since `etag`. */
  listRepos(username: string, etag: string | null): Promise<{ repos: GithubRepo[]; etag: string | null } | null>;
  languages(username: string, repo: string): Promise<RepoLanguageBytes>;
}

export class GithubGoneError extends Error {}

export class HttpGithubClient implements GithubClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async get(path: string, etag?: string | null): Promise<Response> {
    const id = process.env.GITHUB_CLIENT_ID;
    const secret = process.env.GITHUB_CLIENT_SECRET;
    const res = await this.fetchImpl(`${githubApiUrl()}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "SkillGrid-App",
        ...(id && secret ? { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` } : {}),
        ...(etag ? { "If-None-Match": etag } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 403 || res.status === 429) {
      const wait = rateLimitWaitMs(res.headers, Date.now());
      if (wait !== null) throw new RetryAfterError("GitHub rate limit reached", wait);
    }
    if (res.status === 404) throw new GithubGoneError(`GitHub returned 404 for ${path}`);
    if (!res.ok && res.status !== 304) throw new Error(`GitHub returned ${res.status} for ${path}`);
    return res;
  }

  async listRepos(username: string, etag: string | null) {
    const res = await this.get(`/users/${encodeURIComponent(username)}/repos?per_page=100&type=owner&sort=pushed`, etag);
    if (res.status === 304) return null;
    const repos = (await res.json()) as { name: string; fork: boolean; pushed_at: string | null; topics?: string[] }[];
    return {
      // Forks are someone else's work.
      repos: repos.filter((r) => !r.fork).map((r) => ({ name: r.name, pushedAt: r.pushed_at ?? "", topics: r.topics ?? [] })),
      etag: res.headers.get("etag"),
    };
  }

  async languages(username: string, repo: string) {
    const res = await this.get(`/repos/${encodeURIComponent(username)}/${encodeURIComponent(repo)}/languages`);
    return (await res.json()) as RepoLanguageBytes;
  }
}

/** How long GitHub asks us to wait, or null when the 403 isn't about rate limits. */
export function rateLimitWaitMs(headers: Headers, now: number): number | null {
  const after = Number(headers.get("retry-after"));
  if (after > 0) return after * 1000;
  if (headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
    return Math.max(1000, (Number.isFinite(reset) && reset > 0 ? reset : now + 60_000) - now);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Connect, sync, disconnect
// ---------------------------------------------------------------------------

const syncKey = (userId: string) => `github:${userId}`;

/** Records the account a user proved they own, and queues its first sync. */
export async function connectGithub(userId: string, identity: GithubIdentity): Promise<void> {
  const data = {
    username: identity.login,
    githubId: identity.id,
    status: "PENDING" as const,
    lastError: null,
    etag: null,
    requestId: currentContext()?.requestId ?? null,
    connectedAt: new Date(),
  };
  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.githubConnection.findUnique({ where: { userId }, select: { username: true } });
      // Switching accounts: the old account's repositories are no longer theirs to claim.
      if (before && before.username.toLowerCase() !== identity.login.toLowerCase()) {
        await tx.evidenceRecord.deleteMany({ where: { userId, source: "GITHUB" } });
      }
      await tx.githubConnection.upsert({ where: { userId }, create: { userId, ...data }, update: data });
      await tx.profile.upsert({
        where: { userId },
        create: { userId, githubUsername: identity.login },
        update: { githubUsername: identity.login },
      });
      await enqueue(tx, "github.sync", { userId }, { dedupeKey: syncKey(userId), maxAttempts: 5 });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new GithubOAuthError("account_taken", "GitHub account already connected elsewhere");
    throw err;
  }
}

/** "Sync now". */
export async function requestGithubSync(userId: string): Promise<void> {
  // The made-up name on a demo account could belong to somebody on GitHub.
  const { isDemo } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { isDemo: true } });
  if (isDemo) throw conflict("This demo account's GitHub evidence is made up, so there is nothing to sync.");
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.githubConnection.updateMany({
      where: { userId },
      // Dropping the ETag forces a full read: this is what someone presses when the result looks wrong.
      data: { status: "PENDING", lastError: null, etag: null, requestId: currentContext()?.requestId ?? null },
    });
    if (count === 0) throw notFound("Connect a GitHub account first.");
    await enqueue(tx, "github.sync", { userId }, { dedupeKey: syncKey(userId), maxAttempts: 5 });
  });
}

export async function disconnectGithub(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.githubConnection.deleteMany({ where: { userId } });
    await tx.evidenceRecord.deleteMany({ where: { userId, source: "GITHUB" } });
    await tx.profile.updateMany({ where: { userId }, data: { githubUsername: null } });
  });
  await recomputeUserScoresSafely(userId, "GITHUB_SYNCED");
}

const LANGUAGE_FETCH_CONCURRENCY = 5;

async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * Repositories -> skills. Languages may add catalog entries (linguist names
 * are a trusted vocabulary); topics only count when they match one.
 */
export async function scanAccount(
  username: string,
  repos: readonly GithubRepo[],
  client: GithubClient,
): Promise<{ skills: GithubSkill[]; reposScanned: number }> {
  const recent = recentRepos([...repos]);
  const languages = await mapLimited(recent, LANGUAGE_FETCH_CONCURRENCY, async (r) => {
    try {
      return await client.languages(username, r.name);
    } catch (err) {
      // One repository made private mid-scan shouldn't fail the rest; a rate limit must.
      if (err instanceof RetryAfterError) throw err;
      logger.warn("github scan skipped a repository", { err });
      return {};
    }
  });
  const slugByLanguage = new Map<string, string>();
  for (const name of new Set(languages.flatMap((l) => Object.keys(l)))) {
    if (IGNORED_LANGUAGES.has(name)) continue;
    slugByLanguage.set(name, (await resolveGithubLanguage(name)).slug);
  }
  const catalog = await getCatalog();
  const scanned = new Set(recent.map((r) => r.name));
  const withLanguages = [
    ...recent.map((r, i) => ({ ...r, languages: languages[i] })),
    // Beyond the newest 30, topics still count; they came with the listing for free.
    ...repos.filter((r) => !scanned.has(r.name)).map((r) => ({ ...r, languages: {} })),
  ];
  const skills = githubSkillsFromRepos(withLanguages, {
    language: (name) => slugByLanguage.get(name) ?? null,
    topic: (name) => findInCatalog(catalog, name)?.slug ?? null,
  });
  return { skills, reposScanned: recent.length };
}

/** Handler of the "github.sync" job. Safe to run twice: it replaces the whole record. */
export async function syncGithub(userId: string, run: JobRun, client: GithubClient = new HttpGithubClient()): Promise<string> {
  const conn = await prisma.githubConnection.findUnique({ where: { userId } });
  if (!conn) return "not connected"; // disconnected while queued
  await prisma.githubConnection.updateMany({ where: { userId }, data: { status: "SYNCING" } });

  try {
    const hasEvidence = (await prisma.evidenceRecord.count({ where: { userId, source: "GITHUB" } })) > 0;
    const listing = await client.listRepos(conn.username, hasEvidence ? conn.etag : null);
    if (listing === null) {
      await prisma.githubConnection.updateMany({ where: { userId }, data: { status: "OK", lastSyncedAt: new Date(), lastError: null } });
      return "unchanged";
    }
    const { skills, reposScanned } = await scanAccount(conn.username, listing.repos, client);
    const payload: GithubEvidencePayload = {
      version: 3,
      username: conn.username,
      verified: true,
      extractorVersion: GITHUB_EXTRACTOR_VERSION,
      syncedAt: new Date().toISOString(),
      reposScanned,
      skills,
    };
    const saved = await prisma.$transaction(async (tx) => {
      // Lock and re-check: the user may have disconnected or switched accounts during the scan.
      const [row] = await tx.$queryRaw<{ username: string }[]>`
        SELECT username FROM github_connections WHERE "userId" = ${userId} FOR UPDATE`;
      if (!row || row.username !== conn.username) return false;
      await tx.evidenceRecord.deleteMany({ where: { userId, source: "GITHUB" } });
      await tx.evidenceRecord.create({ data: { userId, source: "GITHUB", payload: payload as unknown as Prisma.InputJsonValue } });
      await tx.githubConnection.update({
        where: { userId },
        data: { status: "OK", lastSyncedAt: new Date(), lastError: null, etag: listing.etag, repoCount: listing.repos.length },
      });
      return true;
    });
    if (saved) await recomputeUserScoresSafely(userId, "GITHUB_SYNCED");
    return `${skills.length} skills from ${reposScanned} repositories`;
  } catch (err) {
    const gone = err instanceof GithubGoneError;
    const final = gone || run.attempt >= run.maxAttempts;
    await prisma.githubConnection.updateMany({
      where: { userId },
      data: { status: final ? "FAILED" : "PENDING", lastError: syncErrorText(err, conn.username, final) },
    });
    if (gone) throw new PermanentJobError(err.message);
    throw err;
  }
}

function syncErrorText(err: unknown, username: string, final: boolean): string | null {
  if (err instanceof GithubGoneError) {
    return `GitHub has no account called ${username} any more. Disconnect it and connect your current account.`;
  }
  if (err instanceof RetryAfterError && !final) return "GitHub is limiting requests right now. The sync will run again on its own.";
  if (!final) return null;
  const ref = currentContext()?.requestId;
  return `GitHub couldn't be read. Use "Sync now" to try again${ref ? `, and quote reference ${shortRef(ref)} if it keeps failing` : ""}.`;
}

const RESYNC_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Periodic job: queues a sync for accounts not read in a week, oldest first. */
export async function queueStaleGithubSyncs(now = new Date(), limit = 100): Promise<number> {
  const stale = await prisma.githubConnection.findMany({
    where: {
      status: { in: ["OK", "FAILED"] },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now.getTime() - RESYNC_AFTER_MS) } }],
      user: { isDemo: false, suspendedAt: null },
    },
    orderBy: { lastSyncedAt: "asc" },
    take: limit,
    select: { userId: true },
  });
  for (const { userId } of stale) {
    await enqueue(prisma, "github.sync", { userId }, { dedupeKey: syncKey(userId), maxAttempts: 5 });
  }
  return stale.length;
}

export type GithubStatus = {
  username: string;
  status: "PENDING" | "SYNCING" | "OK" | "FAILED";
  lastSyncedAt: string | null;
  error: string | null;
  repoCount: number;
  skillCount: number;
  demo: boolean;
};

/** What the profile and the onboarding step show. Null when nothing is connected. */
export async function getGithubStatus(userId: string): Promise<GithubStatus | null> {
  const [conn, record] = await Promise.all([
    prisma.githubConnection.findUnique({ where: { userId } }),
    prisma.evidenceRecord.findFirst({ where: { userId, source: "GITHUB" }, select: { payload: true } }),
  ]);
  if (!conn) return null;
  const payload = record?.payload as Partial<GithubEvidencePayload> | undefined;
  return {
    username: conn.username,
    status: conn.status,
    lastSyncedAt: conn.lastSyncedAt?.toISOString() ?? null,
    error: conn.lastError,
    repoCount: conn.repoCount,
    skillCount: payload?.skills?.length ?? 0,
    demo: payload?.demo === true,
  };
}
