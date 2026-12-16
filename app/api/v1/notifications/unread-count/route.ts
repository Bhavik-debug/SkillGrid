import { unreadCount } from "@/lib/notifications";
import { ok, route } from "@/lib/server/api";

// GET /api/v1/notifications/unread-count
export const GET = route({ access: "user" }, async ({ user }) => ok({ unread: await unreadCount(user!.id) }));
