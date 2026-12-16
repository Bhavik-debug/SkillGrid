import { notificationsQuery } from "@/lib/schemas/api";
import { localiseTimes } from "@/lib/local-time";
import { listNotifications } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { ok, parseQuery, route } from "@/lib/server/api";

// GET /api/v1/notifications?unread=true&cursor=... -- newest first, keyset-paginated.
export const GET = route({ access: "user" }, async ({ req, user }) => {
  const q = parseQuery(req, notificationsQuery);
  const { items, nextCursor } = await listNotifications(user!.id, { cursor: q.cursor, limit: q.limit, unreadOnly: q.unread === "true" });
  // Plain text for clients that just show it, in the caller's own time zone.
  const profile = await prisma.profile.findUnique({ where: { userId: user!.id }, select: { timeZone: true } });
  return ok(items.map((n) => ({ ...n, body: localiseTimes(n.body, profile?.timeZone) })), { nextCursor });
});
