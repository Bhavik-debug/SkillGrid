import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Empty, Eyebrow, Pill } from "@/app/ui/primitives";
import { getAdminUser } from "@/lib/admin";
import { listFeedbackComments } from "@/lib/peer-feedback";
import { requireAdmin } from "@/lib/server/authz";

import { AdminForm } from "../AdminForm";
import { moderateCommentAction } from "./actions";

export const metadata: Metadata = { title: "Feedback comments" };

const dateFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });

// Access is enforced by app/admin/layout.tsx, re-checked here and in the service.
export default async function FeedbackCommentsPage() {
  if (!(await getAdminUser())) notFound();
  const comments = await listFeedbackComments(await requireAdmin());

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <header>
        <Eyebrow>Admin</Eyebrow>
        <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight">Feedback comments</h1>
        <p className="mt-2 text-sm text-ink-muted">
          The latest 100 comments teammates left for each other. Hide one that is abusive or reveals private details; the person it is about
          stops seeing it. Authors are shown to admins only.
        </p>
      </header>
      {comments.length === 0 ? (
        <Empty message="No comments yet." />
      ) : (
        <ul className="flex flex-col gap-3">
          {comments.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 rounded-theme-lg border border-border bg-surface px-5 py-4">
              <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                <span>
                  <span className="font-medium text-ink">{c.from?.name ?? c.from?.email ?? "Deleted account"}</span> about{" "}
                  <span className="font-medium text-ink">{c.to.name ?? c.to.email}</span>, {c.hackathon.name}, {dateFormat.format(c.createdAt)}
                </span>
                {c.hiddenAt && <Pill tone="warm">Hidden</Pill>}
              </div>
              <p className="whitespace-pre-line break-words text-sm text-ink">{c.body}</p>
              <AdminForm
                action={moderateCommentAction}
                values={{ id: c.id, hidden: String(!c.hiddenAt) }}
                label={c.hiddenAt ? "Show again" : "Hide comment"}
                danger={!c.hiddenAt}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
