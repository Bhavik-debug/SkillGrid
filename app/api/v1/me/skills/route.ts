import { ok, route } from "@/lib/server/api";
import { getUserSkills } from "@/lib/user-skills";

// GET /api/v1/me/skills -- the caller's self-rated skills.
export const GET = route({ access: "user" }, async ({ user }) => ok(await getUserSkills(user!.id)));
