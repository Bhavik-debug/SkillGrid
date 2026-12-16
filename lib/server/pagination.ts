// Opaque cursors for keyset pagination. A cursor is base64url JSON of the
// sort key of the last row on the page, so the next page is an indexed
// range scan (WHERE (createdAt, id) < (...)) rather than an OFFSET that gets
// slower the deeper you go and skips/duplicates rows under concurrent inserts.

import { badRequest } from "@/lib/server/errors";

export type Cursor = { t: string; id: string };

export function encodeCursor(c: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify({ t: c.createdAt.toISOString(), id: c.id }), "utf8").toString("base64url");
}

export function decodeCursor(raw: string | null | undefined): { createdAt: Date; id: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<Cursor>;
    if (typeof parsed.t !== "string" || typeof parsed.id !== "string" || parsed.id.length > 64) throw new Error();
    const createdAt = new Date(parsed.t);
    if (Number.isNaN(createdAt.getTime())) throw new Error();
    return { createdAt, id: parsed.id };
  } catch {
    throw badRequest("Invalid pagination cursor.");
  }
}

/** Given take+1 rows, returns the page and the cursor for the next one (null at the end). */
export function pageOf<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? encodeCursor(items[items.length - 1]) : null;
  return { items, nextCursor };
}
