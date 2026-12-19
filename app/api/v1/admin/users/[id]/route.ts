import { updateUser } from "@/lib/admin-users";
import { userAdminPatch } from "@/lib/schemas/domain";
import { ok, parseBody, route } from "@/lib/server/api";

// PATCH {"action": "set_role", "role": "ADMIN"} | {"action": "suspend", "reason": "..."} | {"action": "reinstate"}
export const PATCH = route<{ id: string }>({ access: "admin" }, async ({ req, params, user }) =>
  ok(await updateUser(user!, params.id, await parseBody(req, userAdminPatch))),
);
