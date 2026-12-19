import { hackathonsQuery } from "@/lib/schemas/api";
import { searchHackathons } from "@/lib/hackathon-query";
import { ok, parseQuery, route } from "@/lib/server/api";

// GET /api/v1/hackathons -- published hackathons, searchable, keyset-paginated, cached for 60s.
export const GET = route({ access: "user" }, async ({ req }) => {
  const { items, nextCursor } = await searchHackathons(parseQuery(req, hackathonsQuery));
  return ok(items, { nextCursor });
});
