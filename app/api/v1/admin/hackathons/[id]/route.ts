import { setHackathonVisibility, updateHackathon } from "@/lib/hackathon-admin";
import { hackathonFromApi } from "@/lib/hackathon-input";
import { hackathonInput, hackathonVisibility } from "@/lib/schemas/domain";
import { ok, parseBody, route } from "@/lib/server/api";

/** Replaces the details. Leave `slug` out to keep the current one. */
export const PUT = route<{ id: string }>({ access: "admin" }, async ({ req, params, user }) => {
  const body = await parseBody(req, hackathonInput);
  return ok(await updateHackathon(user!, params.id, hackathonFromApi(body), { keepSlug: !body.slug }));
});

/** Publishes or hides it. */
export const PATCH = route<{ id: string }>({ access: "admin" }, async ({ req, params, user }) => {
  const { visibility } = await parseBody(req, hackathonVisibility);
  return ok(await setHackathonVisibility(user!, params.id, visibility));
});
