// The GitHub OAuth flow: proves which GitHub account a user owns. GitHub is a
// per-user evidence source (app/api/github), not a sign-in provider.
//
// The access token is used once, to ask "who is this?", and then dropped. The
// sync job reads public data with the app's own credentials (lib/github.ts).

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { githubConfigured } from "@/lib/config";
import { isGithubErrorReason, sanitizeReturnTo, type GithubErrorReason, type GithubReturnTo } from "@/lib/github-errors";

export const OAUTH_COOKIE = "github_oauth";
export const OAUTH_COOKIE_MAX_AGE = 600;

// GitHub Enterprise Server uses other hosts; the E2E tests point these at a local stand-in.
export const githubWebUrl = () => (process.env.GITHUB_WEB_URL || "https://github.com").replace(/\/$/, "");
export const githubApiUrl = () => (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");

export class GithubOAuthError extends Error {
  constructor(
    readonly reason: GithubErrorReason,
    message: string,
  ) {
    super(message);
    this.name = "GithubOAuthError";
  }
}

export type OAuthAttempt = { state: string; verifier: string; returnTo: GithubReturnTo };

export function startAttempt(returnTo: GithubReturnTo): OAuthAttempt {
  return { state: randomBytes(32).toString("base64url"), verifier: randomBytes(32).toString("base64url"), returnTo };
}

export const encodeAttempt = (a: OAuthAttempt) => Buffer.from(JSON.stringify(a)).toString("base64url");

export function decodeAttempt(cookie: string | undefined): OAuthAttempt | null {
  if (!cookie) return null;
  try {
    const a = JSON.parse(Buffer.from(cookie, "base64url").toString("utf8")) as Partial<OAuthAttempt>;
    if (typeof a.state !== "string" || typeof a.verifier !== "string" || a.state.length < 32) return null;
    return { state: a.state, verifier: a.verifier, returnTo: sanitizeReturnTo(a.returnTo) };
  } catch {
    return null;
  }
}

export function stateMatches(attempt: OAuthAttempt | null, state: string | null): boolean {
  if (!attempt || !state) return false;
  const a = Buffer.from(attempt.state);
  const b = Buffer.from(state);
  return a.length === b.length && timingSafeEqual(a, b);
}

function callbackUrl(): string {
  return new URL("/api/github/callback", process.env.AUTH_URL).toString();
}

/** No scope is requested: identity and public data are all we read. */
export function buildAuthorizeUrl(attempt: OAuthAttempt): string {
  if (!githubConfigured()) throw new GithubOAuthError("not_configured", "GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET or AUTH_URL is not set");
  const url = new URL(`${githubWebUrl()}/login/oauth/authorize`);
  url.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID!);
  url.searchParams.set("redirect_uri", callbackUrl());
  url.searchParams.set("state", attempt.state);
  url.searchParams.set("code_challenge", createHash("sha256").update(attempt.verifier).digest("base64url"));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "false");
  return url.toString();
}

export type GithubIdentity = { id: string; login: string };

/** Exchanges the code and asks GitHub whose it is. The token never leaves this function. */
export async function identify(code: string, verifier: string, fetchImpl: typeof fetch = fetch): Promise<GithubIdentity> {
  if (!githubConfigured()) throw new GithubOAuthError("not_configured", "GitHub OAuth credentials are not set");
  const failed = (why: string) => new GithubOAuthError("exchange_failed", why);
  try {
    const signal = AbortSignal.timeout(10_000);
    const res = await fetchImpl(`${githubWebUrl()}/login/oauth/access_token`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: callbackUrl(),
        code_verifier: verifier,
      }),
      signal,
    });
    if (!res.ok) throw failed(`token exchange returned ${res.status}`);
    const token = (await res.json()) as { access_token?: string; error?: string };
    if (!token.access_token) throw failed(`token exchange refused: ${token.error ?? "no access_token"}`);

    const me = await fetchImpl(`${githubApiUrl()}/user`, {
      headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "SkillGrid-App" },
      signal,
    });
    if (!me.ok) throw failed(`user lookup returned ${me.status}`);
    const user = (await me.json()) as { id?: number; login?: string };
    if (!user.id || !user.login) throw failed("user lookup returned no login");
    return { id: String(user.id), login: user.login };
  } catch (err) {
    if (err instanceof GithubOAuthError) throw err;
    throw failed(err instanceof Error ? err.message : String(err));
  }
}

export { isGithubErrorReason, sanitizeReturnTo };
