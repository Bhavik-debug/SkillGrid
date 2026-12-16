import { NextResponse, type NextRequest } from "next/server";

import { contentSecurityPolicy } from "@/lib/server/csp";
import { logger } from "@/lib/server/logger";
import { REQUEST_ID_HEADER, requestIdFrom } from "@/lib/server/request-context";

// Two things for every response the app renders:
//  - X-Request-Id, so something a person reports can be found in the logs. The
//    page, API route or server action behind it sees the same id.
//  - for pages, a Content-Security-Policy with a fresh nonce. Next.js reads the
//    nonce from the request header and puts it on the scripts it renders.
export function proxy(request: NextRequest) {
  const requestId = requestIdFrom(request.headers);
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);

  const path = request.nextUrl.pathname;
  const isApi = path === "/api" || path.startsWith("/api/");
  const isPrefetch = headers.has("next-router-prefetch") || headers.get("purpose") === "prefetch";
  // API routes and prefetched fragments render no scripts.
  const csp = isApi || isPrefetch ? null : securityPolicy(request, headers);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  if (csp) response.headers.set("Content-Security-Policy", csp);
  // API routes log themselves, with their status and duration. Without the
  // query string, which can hold search terms or OAuth codes.
  if (!isApi && !isPrefetch) logger.info("page request", { requestId, method: request.method, path });
  return response;
}

function securityPolicy(request: NextRequest, headers: Headers): string {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === "development", https: request.nextUrl.protocol === "https:" });
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  return csp;
}

export const config = {
  // Everything but static files, which are the same for everyone and cached.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png).*)"],
};
