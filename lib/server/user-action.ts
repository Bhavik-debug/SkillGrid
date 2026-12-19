// Server actions for signed-in users: runAction plus authentication, the
// request's user id for logs, and a rate limit. Suspended accounts count as
// signed out (lib/server/authz.ts).

import { runAction, type ActionFailure } from "@/lib/server/action";
import { requireUser, type SessionUser } from "@/lib/server/authz";
import { RATE_LIMITS, enforceRateLimit, type RateLimitRule } from "@/lib/server/rate-limit";

export async function userAction<T>(
  name: string,
  work: (user: SessionUser) => Promise<T>,
  opts: { what?: string; onboarded?: boolean; rateLimit?: RateLimitRule } = {},
): Promise<T | ActionFailure> {
  return runAction(
    name,
    async ({ setUser }) => {
      const user = await requireUser({ onboarded: opts.onboarded });
      setUser(user.id);
      await enforceRateLimit(opts.rateLimit ?? RATE_LIMITS.action, `u:${user.id}`);
      return work(user);
    },
    { what: opts.what },
  );
}
