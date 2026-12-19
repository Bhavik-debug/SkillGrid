import { skillRequestDecision } from "@/lib/schemas/domain";
import { ok, parseBody, pathSegment, route } from "@/lib/server/api";
import { conflict } from "@/lib/server/errors";
import { toSlug } from "@/lib/skill-normalize";
import { approveGroup, mergeGroup, rejectGroup } from "@/lib/skill-review";

// POST /api/v1/admin/skill-requests/{key} -- approve, merge or reject every pending request in the group.
export const POST = route<{ key: string }>({ access: "admin" }, async ({ req, params, user }) => {
  const d = await parseBody(req, skillRequestDecision);
  const key = pathSegment(params.key);
  const result =
    d.decision === "approve"
      ? await approveGroup(user!, key, { name: d.name, slug: d.slug ?? toSlug(d.name), category: d.category, aliases: d.aliases.join(", "), strictMatch: d.strictMatch })
      : d.decision === "merge"
        ? await mergeGroup(user!, key, d.target, d.addAlias)
        : await rejectGroup(user!, key, d.reason);
  if (!result.ok) throw conflict(result.error);
  return ok({ message: result.message, users: result.userIds?.length ?? 0 });
});
