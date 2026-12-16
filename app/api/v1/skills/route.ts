import { z } from "zod";

import { ok, parseQuery, route } from "@/lib/server/api";
import { cached } from "@/lib/server/cache";
import { getCatalog } from "@/lib/skill-catalog";
import { isSkillCategory, rankSkills } from "@/lib/skill-catalog-core";

const query = z.object({ q: z.string().trim().max(60).optional(), category: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });

// GET /api/v1/skills?q=react&category=FRAMEWORK -- catalog search (name, slug, aliases).
export const GET = route({ access: "user" }, async ({ req }) => {
  const { q, category, limit } = parseQuery(req, query);
  const catalog = await cached("catalog", "all", 5 * 60_000, getCatalog);
  const pool = category && isSkillCategory(category) ? catalog.filter((s) => s.category === category) : catalog;
  const items = q
    ? rankSkills(pool, q, limit)
    : [...pool].sort((a, b) => b.users - a.users || a.name.localeCompare(b.name)).slice(0, limit).map(({ slug, name, category: c }) => ({ slug, name, category: c }));
  return ok(items, { total: pool.length });
});
