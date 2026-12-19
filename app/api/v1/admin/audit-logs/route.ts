import { auditLogsQuery } from "@/lib/schemas/api";
import { prisma } from "@/lib/prisma";
import { ok, parseQuery, route } from "@/lib/server/api";
import { decodeCursor, pageOf } from "@/lib/server/pagination";

// GET /api/v1/admin/audit-logs -- admins only; newest first, keyset-paginated, filterable.
export const GET = route({ access: "admin" }, async ({ req }) => {
  const q = parseQuery(req, auditLogsQuery);
  const after = decodeCursor(q.cursor);
  const rows = await prisma.auditLog.findMany({
    where: {
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    select: { id: true, actorId: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true, actor: { select: { name: true } } },
  });
  const { items, nextCursor } = pageOf(rows, q.limit);
  return ok(items, { nextCursor });
});
