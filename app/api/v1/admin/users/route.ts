import { listUsers } from "@/lib/admin-users";
import { usersQuery } from "@/lib/schemas/api";
import { ok, parseQuery, route } from "@/lib/server/api";

export const GET = route({ access: "admin" }, async ({ req, user }) => {
  const { items, nextCursor } = await listUsers(user!, parseQuery(req, usersQuery));
  return ok(items, { nextCursor });
});
