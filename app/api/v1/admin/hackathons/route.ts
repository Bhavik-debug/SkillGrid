import { createHackathon, listHackathonsForAdmin } from "@/lib/hackathon-admin";
import { hackathonFromApi } from "@/lib/hackathon-input";
import { hackathonInput } from "@/lib/schemas/domain";
import { created, ok, parseBody, route } from "@/lib/server/api";

// Every hackathon an admin can act on, whatever its visibility.
export const GET = route({ access: "admin" }, async ({ user }) => ok(await listHackathonsForAdmin(user!)));

export const POST = route({ access: "admin" }, async ({ req, user }) =>
  created(await createHackathon(user!, hackathonFromApi(await parseBody(req, hackathonInput)))),
);
