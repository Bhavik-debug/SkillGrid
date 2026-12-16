import { deleteResume, getResume } from "@/lib/resumes";
import { ok, route } from "@/lib/server/api";

export const GET = route<{ id: string }>({ access: "user" }, async ({ user, params }) => ok(await getResume(user!.id, params.id)));

export const DELETE = route<{ id: string }>({ access: "user" }, async ({ user, params }) => {
  await deleteResume(user!.id, params.id);
  return ok({ deleted: true });
});
