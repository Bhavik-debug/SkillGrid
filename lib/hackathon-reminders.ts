// "Starts tomorrow" reminders for everyone taking part in a hackathon
// (in a team, or registered as looking for one). Run by the scheduler.

import { notify } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";

const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Queues one reminder per (hackathon, participant) for published hackathons
 * starting within the next 24 hours. The dedupeKey makes reruns -- the job
 * runs hourly -- harmless: each person is reminded once per hackathon.
 */
export async function sendHackathonReminders(now = new Date()): Promise<{ hackathons: number; queued: number }> {
  const soon = await prisma.hackathon.findMany({
    where: { visibility: "PUBLISHED", startsAt: { gt: now, lte: new Date(now.getTime() + WINDOW_MS) } },
    select: {
      id: true,
      slug: true,
      name: true,
      startsAt: true,
      participations: { select: { userId: true } },
      members: { select: { userId: true } },
    },
  });
  let queued = 0;
  for (const h of soon) {
    const userIds = new Set([...h.participations.map((p) => p.userId), ...h.members.map((m) => m.userId)]);
    await prisma.$transaction(async (tx) => {
      for (const userId of userIds) {
        await notify(tx, {
          userId,
          type: "HACKATHON_REMINDER",
          title: `${h.name} starts soon`,
          // Shown in the reader's time zone (lib/local-time.ts).
          body: `${h.name} starts on ${h.startsAt.toISOString()}.`,
          data: { hackathon: h.slug, startsAt: h.startsAt.toISOString() },
          link: `/hackathons/${h.slug}`,
          dedupeKey: `reminder:${h.id}:${userId}`,
        });
        queued++;
      }
    });
  }
  return { hackathons: soon.length, queued };
}
