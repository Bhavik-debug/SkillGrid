import { getSessionUser } from "@/lib/server/authz";

/**
 * The signed-in admin, or null. Every admin page and action checks this itself.
 * The role comes from the database (User.role); ADMIN_EMAILS only bootstraps it.
 */
export async function getAdminUser(): Promise<{ id: string; email: string } | null> {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN" || !user.email) return null;
  return { id: user.id, email: user.email };
}
