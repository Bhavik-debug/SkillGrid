import { deleteAccount } from "@/lib/account";
import { deleteAccountInput } from "@/lib/schemas/domain";
import { ok, parseBody, route } from "@/lib/server/api";

// DELETE /api/v1/me {"confirm": "delete my account"} -- deletes the caller's account for good.
export const DELETE = route({ access: "user" }, async ({ req, user }) => {
  await parseBody(req, deleteAccountInput);
  await deleteAccount(user!.id);
  return ok({ deleted: true });
});
