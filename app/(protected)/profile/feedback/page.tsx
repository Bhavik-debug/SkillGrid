import type { Metadata } from "next";
import Link from "next/link";

import { Empty, Pill, SectionCard, buttonBase, primaryButtonClass } from "@/app/ui/primitives";
import { getReceivedFeedback, listPendingFeedback } from "@/lib/peer-feedback";
import { pageUser } from "@/lib/server/page";

import { PageHeader } from "../../dashboard/PageHeader";

export const metadata: Metadata = { title: "Peer feedback" };

const dateFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });
const monthFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });

export default async function ReceivedFeedbackPage() {
  // The (protected) layout already guarantees a signed-in, onboarded user.
  const { id: userId } = await pageUser();
  const [{ skills, comments }, pendingAll] = await Promise.all([getReceivedFeedback(userId), listPendingFeedback(userId)]);
  const pending = pendingAll.filter((p) => p.teammates.some((t) => !t.given));

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <PageHeader
        eyebrow="Profile"
        title="Peer feedback"
        description="What teammates said after working with you. Ratings are averaged and never show who gave them."
      />

      <SectionCard title="Skills teammates rated">
        {skills.length === 0 ? (
          <Empty message="No ratings yet. They arrive after a hackathon you took part in with a team has ended." />
        ) : (
          <ul className="-my-3 divide-y divide-border">
            {skills.map((s) => (
              <li key={s.slug} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="font-medium text-ink">{s.name}</span>
                <span className="flex items-center gap-3 text-ink-muted">
                  <span className="font-mono tabular-nums">{s.rating.toFixed(1)} of 5</span>
                  <span>
                    from {s.raters} {s.raters === 1 ? "teammate" : "teammates"}
                  </span>
                  <Pill tone={s.verified ? "trust" : "neutral"}>{s.verified ? "Verified" : "One more to verify"}</Pill>
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Comments">
        {comments.length === 0 ? (
          <Empty message="No comments yet." />
        ) : (
          <ul className="flex flex-col gap-4">
            {comments.map((c) => (
              <li key={c.id}>
                <blockquote className="whitespace-pre-line break-words border-l-2 border-trust pl-3 text-sm text-ink">{c.body}</blockquote>
                <p className="mt-1 pl-3 text-xs text-ink-muted">
                  {c.hackathon}, {monthFormat.format(new Date(`${c.month}-01T00:00:00Z`))}
                </p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {pending.length > 0 && (
        <SectionCard title="Waiting for your feedback">
          <ul className="-my-3 divide-y divide-border">
            {pending.map((p) => (
              <li key={p.team.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <p className="font-medium text-ink">{p.hackathon.name}</p>
                  <p className="text-ink-muted">
                    {p.teammates.filter((t) => !t.given).map((t) => t.name).join(", ")}. Open until {dateFormat.format(p.closesAt)}.
                  </p>
                </div>
                <Link href={`/hackathons/${p.hackathon.slug}/feedback`} className={`${buttonBase} ${primaryButtonClass} w-fit px-3 py-1.5 text-xs`}>
                  Give feedback
                </Link>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      <Link href="/profile" className="w-fit text-sm font-medium text-ink-muted hover:text-trust">
        ← Back to profile
      </Link>
    </main>
  );
}
