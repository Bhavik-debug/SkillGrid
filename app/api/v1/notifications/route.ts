import { z } from "zod";

import { listNotifications } from "@/lib/notifications";
import { ok, parseQuery, route } from "@/lib/server/api";
import { cursor, limit } from "@/lib/server/schemas";

const query = z.object({ cursor, limit, unread: z.enum(["true", "false"]).optional() });

// GET /api/v1/notifications?unread=true&cursor=... -- newest first, keyset-paginated.
export const GET = route({ access: "user" }, async ({ req, user }) => {
  const q = parseQuery(req, query);
  const { items, nextCursor } = await listNotifications(user!.id, { cursor: q.cursor, limit: q.limit, unreadOnly: q.unread === "true" });
  return ok(items, { nextCursor });
});
