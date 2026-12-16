// Framework-light HTTP helpers for route handlers: origin checks, client IP
// and zod-validated query/body parsing. No auth imports, so unit tests can
// load this without the Auth.js runtime.

import type { NextRequest } from "next/server";
import type { z } from "zod";

import { AppError, badRequest } from "@/lib/server/errors";

const MAX_BODY_BYTES = 64 * 1024;
export const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "unknown").trim();
}

/**
 * Same-origin check for state-changing requests. Browsers always send
 * Origin on cross-site POST/PUT/PATCH/DELETE, so a mismatch means another
 * site is trying to ride the session cookie. Non-browser clients (curl,
 * server-to-server) send no Origin and carry no ambient cookie to abuse.
 */
export function isSameOrigin(req: Pick<NextRequest, "headers" | "method">, expectedOrigins: readonly string[]): boolean {
  if (!UNSAFE_METHODS.has(req.method)) return true;
  const origin = req.headers.get("origin");
  if (origin) return expectedOrigins.includes(origin);
  const site = req.headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

export function expectedOrigins(req: NextRequest): string[] {
  const origins = [req.nextUrl.origin];
  if (process.env.AUTH_URL) {
    try {
      origins.push(new URL(process.env.AUTH_URL).origin);
    } catch {
      /* ignore malformed AUTH_URL */
    }
  }
  return origins;
}

/** A path segment, percent-decoded. A malformed escape stays as it is and simply won't match anything. */
export function pathSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Postgres can't store NUL in text, so it would surface as a 500 from deep inside a query.
const NUL_MESSAGE = "Text can't contain null characters.";

function hasNul(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\0");
  if (value && typeof value === "object") return Object.values(value).some(hasNul);
  return false;
}

function zodDetails(error: z.ZodError) {
  return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Validates the query string. Repeated keys become arrays. */
export function parseQuery<T extends z.ZodTypeAny>(req: NextRequest, schema: T): z.infer<T> {
  const raw: Record<string, string | string[]> = {};
  for (const key of new Set(req.nextUrl.searchParams.keys())) {
    const all = req.nextUrl.searchParams.getAll(key);
    if (all.some((v) => v.includes("\0"))) throw badRequest(NUL_MESSAGE);
    raw[key] = all.length > 1 ? all : all[0];
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new AppError("VALIDATION_FAILED", "Invalid query parameters.", { details: zodDetails(r.error) });
  return r.data;
}

/** Reads and validates a JSON body, capped at 64KB. */
export async function parseBody<T extends z.ZodTypeAny>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) throw badRequest("Expected an application/json body.");
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw badRequest("Request body is too large.");
  let json: unknown;
  try {
    json = text.length ? JSON.parse(text) : {};
  } catch {
    throw badRequest("Malformed JSON body.");
  }
  if (hasNul(json)) throw badRequest(NUL_MESSAGE);
  const r = schema.safeParse(json);
  if (!r.success) throw new AppError("VALIDATION_FAILED", "Invalid request body.", { details: zodDetails(r.error) });
  return r.data;
}
