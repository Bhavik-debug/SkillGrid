import { z } from "zod";

import { getPreferences, setPreferences } from "@/lib/notifications";
import { NOTIFICATION_TYPES } from "@/lib/notifications-core";
import { ok, parseBody, route } from "@/lib/server/api";

const body = z.object({
  preferences: z
    .array(z.object({ type: z.enum(NOTIFICATION_TYPES), inApp: z.boolean(), email: z.boolean() }))
    .min(1)
    .max(NOTIFICATION_TYPES.length),
});

// GET /api/v1/notifications/preferences -- per-type in-app/email settings (defaults filled in).
export const GET = route({ access: "user" }, async ({ user }) => ok(await getPreferences(user!.id)));

// PUT /api/v1/notifications/preferences -- upsert the given types; others keep their setting.
export const PUT = route({ access: "user" }, async ({ req, user }) => {
  const { preferences } = await parseBody(req, body);
  await setPreferences(user!.id, preferences);
  return ok(await getPreferences(user!.id));
});
