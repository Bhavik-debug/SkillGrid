import { preferencesBody } from "@/lib/schemas/api";
import { getPreferences, setPreferences } from "@/lib/notifications";
import { ok, parseBody, route } from "@/lib/server/api";

// GET /api/v1/notifications/preferences -- per-type in-app/email settings (defaults filled in).
export const GET = route({ access: "user" }, async ({ user }) => ok(await getPreferences(user!.id)));

// PUT /api/v1/notifications/preferences -- upsert the given types; others keep their setting.
export const PUT = route({ access: "user" }, async ({ req, user }) => {
  const { preferences } = await parseBody(req, preferencesBody);
  await setPreferences(user!.id, preferences);
  return ok(await getPreferences(user!.id));
});
