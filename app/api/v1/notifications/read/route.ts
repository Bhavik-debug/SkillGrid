import { markReadBody } from "@/lib/schemas/api";
import { markRead } from "@/lib/notifications";
import { ok, parseBody, route } from "@/lib/server/api";

// POST /api/v1/notifications/read {"ids": [...]} | {"all": true} -- bulk mark as read.
// Ids that aren't the caller's are ignored (scoped by userId), never an error that leaks existence.
export const POST = route({ access: "user" }, async ({ req, user }) => {
  const b = await parseBody(req, markReadBody);
  return ok({ updated: await markRead(user!.id, "all" in b ? "all" : b.ids) });
});
