// Route-handler plumbing for the versioned REST API (app/api/v1).
//
// Every handler goes through route(), which gives it:
//   - a request id (echoed as X-Request-Id and in error bodies)
//   - authentication / admin authorisation from the DB-backed session user
//   - CSRF protection for cookie-authenticated unsafe methods (Origin check)
//   - rate limiting per user (or per IP when anonymous)
//   - zod validation helpers for query strings and JSON bodies
//   - one response envelope: { data, meta? } or { error: { code, message, details?, requestId } }
//   - structured logs with latency, and no internal detail leaked on 500s

import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";
import { AppError, forbidden, notFound } from "@/lib/server/errors";
import { UNSAFE_METHODS as UNSAFE, clientIp, expectedOrigins, isSameOrigin, pathSegment } from "@/lib/server/http";
import { requireAdmin, requireUser, type SessionUser } from "@/lib/server/authz";
import { logger, type Logger } from "@/lib/server/logger";
import { runWithContext, setContextUser } from "@/lib/server/request-context";
import { RATE_LIMITS, enforceRateLimit, rateLimitHeaders, type RateLimitRule } from "@/lib/server/rate-limit";


export type ApiContext<P> = {
  req: NextRequest;
  params: P;
  user: SessionUser | null;
  requestId: string;
  log: Logger;
};

type Access = "public" | "user" | "onboarded" | "admin";

export type RouteOptions = { access: Access; rateLimit?: RateLimitRule };

export class ApiResponse<T> {
  constructor(
    readonly data: T,
    readonly init: { status?: number; meta?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ) {}
}

export const ok = <T>(data: T, meta?: Record<string, unknown>) => new ApiResponse(data, { meta });
export const created = <T>(data: T) => new ApiResponse(data, { status: 201 });

export function errorResponse(err: AppError, requestId: string): NextResponse {
  return NextResponse.json(
    { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}), requestId } },
    { status: err.status, headers: { "X-Request-Id": requestId, ...(err.headers ?? {}) } },
  );
}

export function route<P = Record<string, never>>(
  opts: RouteOptions,
  handler: (ctx: ApiContext<P>) => Promise<ApiResponse<unknown> | Response>,
) {
  return async (req: NextRequest, context: { params: Promise<P> }): Promise<Response> => {
    const requestId = req.headers.get("x-request-id")?.slice(0, 64) || randomUUID();
    const started = Date.now();
    return runWithContext({ requestId }, async () => {
    const log = logger.child({ requestId, method: req.method, path: req.nextUrl.pathname });
    let status = 500;
    try {
      if (!isSameOrigin(req, expectedOrigins(req))) throw forbidden("Cross-site request blocked.");

      let user: SessionUser | null = null;
      if (opts.access === "admin") user = await requireAdmin();
      else if (opts.access === "user") user = await requireUser();
      else if (opts.access === "onboarded") user = await requireUser({ onboarded: true });

      if (user) setContextUser(user.id);

      const rule = opts.rateLimit ?? (UNSAFE.has(req.method) ? RATE_LIMITS.write : RATE_LIMITS.read);
      const rl = await enforceRateLimit(rule, user ? `u:${user.id}` : `ip:${clientIp(req)}`);

      const params = ((await context?.params) ?? {}) as P;
      // No id or slug contains a NUL, and Postgres refuses to even look for one.
      if (Object.values(params as Record<string, string>).some((v) => pathSegment(v).includes("\0"))) throw notFound();
      const result = await handler({ req, params, user, requestId, log });
      if (result instanceof Response) {
        status = result.status;
        result.headers.set("X-Request-Id", requestId);
        return result;
      }
      status = result.init.status ?? 200;
      return NextResponse.json(
        { data: result.data, ...(result.init.meta ? { meta: result.init.meta } : {}) },
        {
          status,
          headers: { "X-Request-Id": requestId, "Cache-Control": "no-store", ...rateLimitHeaders(rl), ...(result.init.headers ?? {}) },
        },
      );
    } catch (err) {
      if (err instanceof AppError) {
        status = err.status;
        return errorResponse(err, requestId);
      }
      log.error("unhandled API error", { err });
      return errorResponse(new AppError("INTERNAL", `Something went wrong. Quote reference ${requestId.slice(0, 8)} if it keeps happening.`), requestId);
    } finally {
      log.info("api request", { status, ms: Date.now() - started });
    }
    });
  };
}


export { parseBody, parseQuery, pathSegment } from "@/lib/server/http";
