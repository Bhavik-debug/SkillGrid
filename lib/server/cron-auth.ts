import { timingSafeEqual } from "node:crypto";

/** Constant-time check of "Authorization: Bearer $CRON_SECRET". No secret configured = refuse all. */
export function isCronAuthorised(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
