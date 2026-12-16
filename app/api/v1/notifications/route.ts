import { notificationsQuery } from "@/lib/schemas/api";
import { listNotifications } from "@/lib/notifications";
import { ok, parseQuery, route } from "@/lib/server/api";

// GET /api/v1/notifications?unread=true&cursor=... -- newest first, keyset-paginated.
export const GET = route({ access: "user" }, async ({ req, user }) => {
  const q = parseQuery(req, notificationsQuery);
  const { items, nextCursor } = await listNotifications(user!.id, { cursor: q.cursor, limit: q.limit, unreadOnly: q.unread === "true" });
  return ok(items, { nextCursor });
});
