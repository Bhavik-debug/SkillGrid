import { getPublicProfile } from "@/lib/profiles";
import { ok, route } from "@/lib/server/api";
import { notFound } from "@/lib/server/errors";
import { id } from "@/lib/server/schemas";

// GET /api/v1/developers/{id} -- a member's public profile (never email, resume files or evidence payloads).
export const GET = route<{ id: string }>({ access: "onboarded" }, async ({ params }) => {
  const parsed = id.safeParse(params.id);
  const profile = parsed.success ? await getPublicProfile(parsed.data) : null;
  if (!profile) throw notFound("That developer doesn't exist.");
  return ok(profile);
});
