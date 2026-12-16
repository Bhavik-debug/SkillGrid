import type { Metadata } from "next";
import Link from "next/link";

import { LocalTime } from "@/app/ui/LocalTime";
import { Empty, Eyebrow, SecondaryButton, SectionCard } from "@/app/ui/primitives";
import { emailConfigured } from "@/lib/email";
import { splitTimes } from "@/lib/local-time";
import { getPreferences, listNotifications } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { pageUser } from "@/lib/server/page";

import { markReadAction } from "./actions";
import { PreferencesForm } from "./PreferencesForm";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const { id: userId } = await pageUser();
  const params = await searchParams;
  const cursor = typeof params.cursor === "string" ? params.cursor : null;
  const unreadOnly = params.unread === "1";

  let page: Awaited<ReturnType<typeof listNotifications>>;
  try {
    page = await listNotifications(userId, { cursor, limit: 20, unreadOnly });
  } catch {
    page = await listNotifications(userId, { limit: 20, unreadOnly }); // tampered cursor: start over
  }
  const [prefs, profile] = await Promise.all([
    getPreferences(userId),
    prisma.profile.findUnique({ where: { userId }, select: { timeZone: true } }),
  ]);
  const timeZone = profile?.timeZone ?? null;
  const hasUnread = page.items.some((n) => !n.readAt);

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Inbox</Eyebrow>
          <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-ink sm:text-4xl">Notifications</h1>
          <p className="mt-2 text-sm text-ink-muted">Team invites, join requests, membership changes and reminders.</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Link href={unreadOnly ? "/notifications" : "/notifications?unread=1"} className="text-ink-muted underline-offset-2 hover:text-trust hover:underline">
            {unreadOnly ? "Show all" : "Unread only"}
          </Link>
          <form action={markReadAction}>
            <SecondaryButton type="submit" className="px-3 py-1.5 text-xs">
              Mark all read
            </SecondaryButton>
          </form>
        </div>
      </header>

      <SectionCard title={unreadOnly ? "Unread" : "All notifications"}>
        {page.items.length === 0 ? (
          <Empty message={unreadOnly ? "You're all caught up." : "No notifications yet."} />
        ) : (
          <ul className="-my-3 divide-y divide-border">
            {page.items.map((n) => (
              <li key={n.id} className="flex items-start gap-3 py-3">
                <span
                  aria-hidden="true"
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[2px] ${n.readAt ? "border border-border-strong" : "bg-accent"}`}
                />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${n.readAt ? "text-ink-muted" : "font-medium text-ink"}`}>
                    {n.link ? (
                      <Link href={n.link} className="underline-offset-2 hover:text-trust hover:underline">
                        {n.title}
                      </Link>
                    ) : (
                      n.title
                    )}
                    {!n.readAt && <span className="sr-only"> (unread)</span>}
                  </p>
                  {n.body && <p className="mt-0.5 text-xs text-ink-muted">{splitTimes(n.body).map((part, i) => (typeof part === "string" ? part : <LocalTime key={i} iso={part.toISOString()} timeZone={timeZone} />))}</p>}
                  <p className="mt-1 font-mono text-[11px] text-ink-muted"><LocalTime iso={n.createdAt.toISOString()} timeZone={timeZone} /></p>
                </div>
                {!n.readAt && (
                  <form action={markReadAction}>
                    <input type="hidden" name="id" value={n.id} />
                    <button type="submit" className="rounded-theme-sm px-2 py-1 text-xs text-ink-muted hover:text-trust">
                      Mark read
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {(page.nextCursor || cursor) && (
          <div className="mt-4 flex gap-4 border-t border-border pt-3 text-sm">
            {cursor && (
              <Link href={unreadOnly ? "/notifications?unread=1" : "/notifications"} className="text-ink-muted hover:text-trust">
                ← Newest
              </Link>
            )}
            {page.nextCursor && (
              <Link
                href={`/notifications?${new URLSearchParams({ ...(unreadOnly ? { unread: "1" } : {}), cursor: page.nextCursor })}`}
                className="text-ink-muted hover:text-trust"
              >
                Older →
              </Link>
            )}
          </div>
        )}
        {hasUnread && <p className="sr-only">You have unread notifications.</p>}
      </SectionCard>

      <SectionCard title="Notification preferences">
        <PreferencesForm prefs={prefs} emailEnabled={emailConfigured()} />
      </SectionCard>
    </main>
  );
}
