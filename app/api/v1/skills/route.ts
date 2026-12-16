import { skillsQuery } from "@/lib/schemas/api";
import { ok, parseQuery, route } from "@/lib/server/api";
import { cached } from "@/lib/server/cache";
import { getCatalog } from "@/lib/skill-catalog";
import { rankSkills } from "@/lib/skill-catalog-core";

// GET /api/v1/skills?q=react&category=FRAMEWORK -- catalog search (name, slug, aliases).
// meta.total counts the matches, meta.catalogSize the whole catalog.
export const GET = route({ access: "user" }, async ({ req }) => {
  const { q, category, limit } = parseQuery(req, skillsQuery);
  const catalog = await cached("catalog", "all", 5 * 60_000, getCatalog);
  const pool = category ? catalog.filter((s) => s.category === category) : catalog;
  const matches = q
    ? rankSkills(pool, q, Infinity)
    : [...pool].sort((a, b) => b.users - a.users || a.name.localeCompare(b.name)).map(({ slug, name, category: c }) => ({ slug, name, category: c }));
  return ok(matches.slice(0, limit), { total: matches.length, catalogSize: catalog.length });
});
