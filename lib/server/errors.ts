// Application error hierarchy. Services throw these for expected failures;
// lib/server/api.ts maps them to HTTP responses. Anything else is a bug and
// becomes a 500 with no internal detail leaked to the client.

export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_FAILED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  readonly headers?: Record<string, string>;

  constructor(code: ErrorCode, message: string, opts: { details?: unknown; headers?: Record<string, string> } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS[code];
    this.details = opts.details;
    this.headers = opts.headers;
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError("BAD_REQUEST", message, { details });
export const unauthenticated = (message = "Sign in to continue.") => new AppError("UNAUTHENTICATED", message);
export const forbidden = (message = "You don't have permission to do that.") => new AppError("FORBIDDEN", message);
export const notFound = (message = "Not found.") => new AppError("NOT_FOUND", message);
export const conflict = (message: string) => new AppError("CONFLICT", message);


/**
 * Maps a domain RuleResult failure (lib/teams.ts, lib/team-rules.ts) onto an
 * HTTP-meaningful error: permission failures -> 403, missing things -> 404,
 * every other rule (full team, ended hackathon, duplicate) -> 409.
 */
export function ruleError(error: string): AppError {
  if (/^Only |can't respond|can only|not allowed/i.test(error)) return new AppError("FORBIDDEN", error);
  if (/no longer exists|doesn't exist|not found/i.test(error)) return new AppError("NOT_FOUND", error);
  return new AppError("CONFLICT", error);
}

export function unwrapRule(result: { ok: true } | { ok: false; error: string }): void {
  if (!result.ok) throw ruleError(result.error);
}
