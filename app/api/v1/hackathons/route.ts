import { z } from "zod";

import { searchHackathons } from "@/lib/hackathon-query";
import { ok, parseQuery, route } from "@/lib/server/api";
import { cursor, limit } from "@/lib/server/schemas";

const query = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["open", "upcoming", "running", "ended", "all"]).default("open"),
  source: z.enum(["devfolio", "unstop", "devpost"]).optional(),
  cursor,
  limit,
});

// GET /api/v1/hackathons -- published hackathons, searchable, keyset-paginated, cached for 60s.
export const GET = route({ access: "user" }, async ({ req }) => {
  const { items, nextCursor } = await searchHackathons(parseQuery(req, query));
  return ok(items, { nextCursor });
});
