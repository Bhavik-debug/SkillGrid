import { NextResponse, type NextRequest } from "next/server";

import { GithubOAuthError, OAUTH_COOKIE, OAUTH_COOKIE_MAX_AGE, buildAuthorizeUrl, encodeAttempt, startAttempt } from "@/lib/github-oauth";
import { sanitizeReturnTo } from "@/lib/github-errors";
import { getSessionUser } from "@/lib/server/authz";
import { logger } from "@/lib/server/logger";

// GET /api/github/start?returnTo=/dashboard|/profile|/onboarding
// Full-page navigation only: GitHub's consent screen can't be fetched.
export async function GET(request: NextRequest) {
  if (!(await getSessionUser())) return NextResponse.redirect(new URL("/", request.url));

  const returnTo = sanitizeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const attempt = startAttempt(returnTo);
  let authorizeUrl: string;
  try {
    authorizeUrl = buildAuthorizeUrl(attempt);
  } catch (err) {
    const reason = err instanceof GithubOAuthError ? err.reason : "exchange_failed";
    logger.warn("github connect could not start", { reason, err });
    return NextResponse.redirect(new URL(`${returnTo}?github=error&reason=${reason}`, request.url));
  }

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OAUTH_COOKIE, encodeAttempt(attempt), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/github",
    maxAge: OAUTH_COOKIE_MAX_AGE,
  });
  return response;
}
