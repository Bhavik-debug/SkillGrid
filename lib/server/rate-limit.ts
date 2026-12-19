// Fixed-window rate limiting on the shared KV store (Redis in production).
//
// Fixed windows allow a burst of up to 2x the limit across a boundary; that
// is acceptable for abuse protection here and costs one round trip per
// request (INCR + PEXPIRE NX in a MULTI). On a store failure the request is
// allowed and the failure logged: a Redis outage should not take the API down.

import { AppError } from "@/lib/server/errors";
import { kv } from "@/lib/server/kv";
import { logger } from "@/lib/server/logger";

export type RateLimitRule = { name: string; limit: number; windowMs: number };

export const RATE_LIMITS = {
  read: { name: "read", limit: 120, windowMs: 60_000 },
  write: { name: "write", limit: 30, windowMs: 60_000 },
  // Form posts and the save-as-you-go skill picker.
  action: { name: "action", limit: 120, windowMs: 60_000 },
  ai: { name: "ai", limit: 6, windowMs: 60_000 },
  upload: { name: "upload", limit: 5, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitResult = { allowed: boolean; remaining: number; resetMs: number; limit: number };

export async function checkRateLimit(rule: RateLimitRule, subject: string): Promise<RateLimitResult> {
  try {
    const { value, ttlMs } = await kv().incr(`rl:${rule.name}:${subject}`, rule.windowMs);
    return { allowed: value <= rule.limit, remaining: Math.max(0, rule.limit - value), resetMs: ttlMs, limit: rule.limit };
  } catch (err) {
    logger.warn("rate limiter unavailable, allowing request", { rule: rule.name, err });
    return { allowed: true, remaining: rule.limit, resetMs: rule.windowMs, limit: rule.limit };
  }
}

export function rateLimitHeaders(r: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(r.limit),
    "X-RateLimit-Remaining": String(r.remaining),
    "X-RateLimit-Reset": String(Math.ceil(r.resetMs / 1000)),
  };
}

/** Throws RATE_LIMITED (429 with Retry-After) when the subject is over the limit. */
export async function enforceRateLimit(rule: RateLimitRule, subject: string): Promise<RateLimitResult> {
  const r = await checkRateLimit(rule, subject);
  if (!r.allowed) {
    throw new AppError("RATE_LIMITED", "Too many requests. Please slow down.", {
      headers: { ...rateLimitHeaders(r), "Retry-After": String(Math.ceil(r.resetMs / 1000)) },
    });
  }
  return r;
}
