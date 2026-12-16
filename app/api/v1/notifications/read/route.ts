import { z } from "zod";

import { markRead } from "@/lib/notifications";
import { ok, parseBody, route } from "@/lib/server/api";
import { id } from "@/lib/server/schemas";

const body = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(id).min(1).max(100) })]);

// POST /api/v1/notifications/read {"ids": [...]} | {"all": true} -- bulk mark as read.
// Ids that aren't the caller's are ignored (scoped by userId), never an error that leaks existence.
export const POST = route({ access: "user" }, async ({ req, user }) => {
  const b = await parseBody(req, body);
  return ok({ updated: await markRead(user!.id, "all" in b ? "all" : b.ids) });
});
