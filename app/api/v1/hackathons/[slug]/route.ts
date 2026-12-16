import { ok, route } from "@/lib/server/api";
import { notFound } from "@/lib/server/errors";
import { slug } from "@/lib/server/schemas";
import { getHackathonView } from "@/lib/teams";

// GET /api/v1/hackathons/{slug} -- the hackathon plus the caller's team and participation in it.
export const GET = route<{ slug: string }>({ access: "onboarded" }, async ({ params, user }) => {
  const s = slug.safeParse(params.slug);
  if (!s.success) throw notFound("That hackathon doesn't exist.");
  const view = await getHackathonView(user!.id, s.data);
  if (!view) throw notFound("That hackathon doesn't exist.");
  return ok(view);
});
