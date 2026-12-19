// Notifications: enqueue inside the caller's transaction, deliver from the
// job worker, read/mark scoped strictly to the signed-in user.

import { Prisma, type NotificationType } from "@prisma/client";

import { enqueue, type Db } from "@/lib/jobs/queue";
import { localiseTimes } from "@/lib/local-time";
import {
  NOTIFICATION_TYPES,
  defaultPreference,
  notificationPayloadSchema,
  type NotificationPayload,
  type NotificationTypeName,
} from "@/lib/notifications-core";
import { prisma } from "@/lib/prisma";
import { decodeCursor, pageOf } from "@/lib/server/pagination";

export const NOTIFICATION_JOB = "notification.send";

/**
 * Queues a notification as part of the caller's transaction (pass `tx`).
 * Nothing user-visible happens until the transaction commits and a worker
 * picks the job up, so a rolled-back action never notifies anyone.
 */
export async function notify(db: Db, payload: NotificationPayload): Promise<void> {
  const parsed = notificationPayloadSchema.parse(payload);
  await enqueue(db, NOTIFICATION_JOB, parsed, { maxAttempts: 5 });
}

/**
 * Worker side: writes the in-app row (if the user wants it) and queues an
 * email (if they opted in). Idempotent through Notification.dedupeKey, so a
 * retried job never duplicates a notification.
 */
export async function deliverNotification(raw: unknown): Promise<"delivered" | "muted" | "duplicate" | "no-user"> {
  const p = notificationPayloadSchema.parse(raw);
  const [user, pref] = await Promise.all([
    prisma.user.findUnique({ where: { id: p.userId }, select: { id: true, profile: { select: { timeZone: true } } } }),
    prisma.notificationPreference.findUnique({ where: { userId_type: { userId: p.userId, type: p.type } } }),
  ]);
  if (!user) return "no-user";
  const { inApp, email } = pref ?? defaultPreference(p.type);

  let result: "delivered" | "muted" | "duplicate" = "muted";
  if (inApp) {
    const { count } = await prisma.notification.createMany({
      data: [
        {
          userId: p.userId,
          type: p.type,
          title: p.title,
          body: p.body,
          link: p.link ?? null,
          data: (p.data ?? {}) as Prisma.InputJsonValue,
          dedupeKey: p.dedupeKey ?? null,
        },
      ],
      skipDuplicates: true,
    });
    result = count === 1 ? "delivered" : "duplicate";
  }
  if (email && result !== "duplicate") {
    await enqueue(
      prisma,
      "email.send",
      { userId: p.userId, subject: p.title, text: `${localiseTimes(p.body, user.profile?.timeZone)}${p.link ? `\n\n${process.env.AUTH_URL ?? ""}${p.link}` : ""}` },
      { dedupeKey: p.dedupeKey ? `email:${p.dedupeKey}` : undefined },
    );
  }
  return result;
}

export type NotificationView = {
  id: string;
  type: NotificationType;
  title: string;
  /** May contain ISO timestamps: see lib/local-time.ts. */
  body: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
};

const VIEW_SELECT = { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true } as const;

/** Newest first, keyset-paginated on (createdAt, id). */
export async function listNotifications(
  userId: string,
  opts: { cursor?: string | null; limit?: number; unreadOnly?: boolean } = {},
): Promise<{ items: NotificationView[]; nextCursor: string | null }> {
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const after = decodeCursor(opts.cursor);
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      ...(opts.unreadOnly ? { readAt: null } : {}),
      ...(after
        ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: VIEW_SELECT,
  });
  return pageOf(rows, limit);
}

export function unreadCount(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

/**
 * Marks the given notifications (or all) read. The userId filter makes ids
 * belonging to anyone else a silent no-op rather than an IDOR.
 */
export async function markRead(userId: string, ids: readonly string[] | "all"): Promise<number> {
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null, ...(ids === "all" ? {} : { id: { in: [...ids] } }) },
    data: { readAt: new Date() },
  });
  return count;
}

export type PreferenceView = { type: NotificationTypeName; inApp: boolean; email: boolean };

export async function getPreferences(userId: string): Promise<PreferenceView[]> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId } });
  const byType = new Map(rows.map((r) => [r.type, r]));
  return NOTIFICATION_TYPES.map((type) => {
    const row = byType.get(type);
    return { type, ...(row ? { inApp: row.inApp, email: row.email } : defaultPreference(type)) };
  });
}

export async function setPreferences(userId: string, prefs: readonly PreferenceView[]): Promise<void> {
  await prisma.$transaction(
    prefs.map((p) =>
      prisma.notificationPreference.upsert({
        where: { userId_type: { userId, type: p.type } },
        create: { userId, type: p.type, inApp: p.inApp, email: p.email },
        update: { inApp: p.inApp, email: p.email },
      }),
    ),
  );
}
