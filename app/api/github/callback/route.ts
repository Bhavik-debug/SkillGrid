import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { connectGithub } from "@/lib/github";
import { sanitizeReturnTo, type GithubErrorReason } from "@/lib/github-errors";
import { GithubOAuthError, OAUTH_COOKIE, decodeAttempt, identify, stateMatches } from "@/lib/github-oauth";
import { kickWorker } from "@/lib/jobs/kick";
import { getSessionUser } from "@/lib/server/authz";
import { logger } from "@/lib/server/logger";
import { runWithContext } from "@/lib/server/request-context";

// GET /api/github/callback?code&state (or ?error). Confirms which account the
// user owns, stores the connection and queues a sync. The state is checked
// before anything else in the query is believed.
export async function GET(request: NextRequest) {
  return runWithContext({ requestId: randomUUID() }, async () => {
    const attempt = decodeAttempt(request.cookies.get(OAUTH_COOKIE)?.value);
    const finish = (reason?: GithubErrorReason) => {
      const url = new URL(attempt?.returnTo ?? sanitizeReturnTo(null), request.url);
      url.searchParams.set("github", reason ? "error" : "connected");
      if (reason) url.searchParams.set("reason", reason);
      const response = NextResponse.redirect(url);
      response.cookies.set(OAUTH_COOKIE, "", { path: "/api/github", maxAge: 0 });
      return response;
    };

    const user = await getSessionUser();
    if (!user) return NextResponse.redirect(new URL("/", request.url));

    const query = request.nextUrl.searchParams;
    if (!stateMatches(attempt, query.get("state"))) return finish("state_mismatch");
    if (query.get("error")) return finish(query.get("error") === "access_denied" ? "denied" : "exchange_failed");
    const code = query.get("code");
    if (!code) return finish("exchange_failed");

    try {
      await connectGithub(user.id, await identify(code, attempt!.verifier));
      kickWorker();
      return finish();
    } catch (err) {
      const reason = err instanceof GithubOAuthError ? err.reason : "exchange_failed";
      logger.error("github connect failed", { userId: user.id, reason, err });
      return finish(reason);
    }
  });
}
