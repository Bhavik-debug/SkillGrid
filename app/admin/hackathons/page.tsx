import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { SafeExternalLink } from "@/app/ui/SafeExternalLink";
import { Empty, Eyebrow, Pill } from "@/app/ui/primitives";
import { getAdminUser } from "@/lib/admin";
import { SOURCE_LABEL, isFeedSource } from "@/lib/hackathon-feeds-core";
import { listHackathonsForAdmin, type AdminHackathon } from "@/lib/hackathon-admin";
import { requireAdmin } from "@/lib/server/authz";

import { AdminForm } from "../AdminForm";
import { publishAllPendingAction, setVisibilityAction } from "./actions";
import { HackathonForm } from "./HackathonForm";
import { SyncButton } from "./SyncButton";

export const metadata: Metadata = {
  title: "Hackathons",
};

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});

type Row = AdminHackathon;

/** "2026-12-16T09:30" in IST, for datetime-local inputs. */
const istInput = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16);

function VisibilityButton({ id, to, label }: { id: string; to: "PUBLISHED" | "HIDDEN"; label: string }) {
  return <AdminForm action={setVisibilityAction} values={{ id, visibility: to }} label={label} />;
}

function HackathonItem({ h }: { h: Row }) {
  const source = isFeedSource(h.source) ? SOURCE_LABEL[h.source] : "Admin";
  return (
    <li className="flex flex-col gap-3 rounded-theme-lg border border-border bg-surface px-5 py-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-ink">
            {h.visibility === "PENDING" ? (
              h.name
            ) : (
              <Link href={`/hackathons/${h.slug}`} className="hover:text-trust">
                {h.name}
              </Link>
            )}
          </h3>
          <Pill tone={h.source ? "warm" : "neutral"}>{source}</Pill>
          {h.adminEditedAt && <Pill>Edited by hand</Pill>}
          {h.isDemo && <Pill>Demo</Pill>}
        </div>
        <p className="mt-1 text-sm text-ink-muted">
          {dateFormat.format(h.startsAt)} to {dateFormat.format(h.endsAt)} IST
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Teams of {h.teamSizeMin === h.teamSizeMax ? h.teamSizeMin : `${h.teamSizeMin} to ${h.teamSizeMax}`} ·{" "}
          {h._count.teams} {h._count.teams === 1 ? "team" : "teams"}
          {h.location && ` · ${h.location}`}
          {h.url && (
            <>
              {" · "}
              <SafeExternalLink href={h.url} className="underline-offset-2 hover:underline">
                source ↗
              </SafeExternalLink>
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {h.visibility === "PENDING" && <VisibilityButton id={h.id} to="PUBLISHED" label="Publish" />}
        {h.visibility !== "HIDDEN" && <VisibilityButton id={h.id} to="HIDDEN" label="Hide" />}
        {h.visibility === "HIDDEN" && <VisibilityButton id={h.id} to="PUBLISHED" label="Restore" />}
      </div>
      </div>
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-ink-muted hover:text-ink">Edit details</summary>
        <div className="mt-3">
          <HackathonForm
            hackathon={{
              id: h.id,
              name: h.name,
              startsAt: istInput(h.startsAt),
              endsAt: istInput(h.endsAt),
              teamSizeMin: h.teamSizeMin,
              teamSizeMax: h.teamSizeMax,
              location: h.location ?? "",
              url: h.url ?? "",
            }}
          />
        </div>
      </details>
    </li>
  );
}

function Group({
  title,
  rows,
  empty,
  action,
}: {
  title: string;
  rows: Row[];
  empty: string;
  action?: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>
          {title} ({rows.length})
        </Eyebrow>
        {action}
      </div>
      {rows.length === 0 ? (
        <Empty message={empty} />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((h) => (
            <HackathonItem key={h.id} h={h} />
          ))}
        </ul>
      )}
    </section>
  );
}

// Access is enforced by app/admin/layout.tsx, re-checked here and in the actions.
export default async function AdminHackathonsPage() {
  if (!(await getAdminUser())) notFound();
  const hackathons = await listHackathonsForAdmin(await requireAdmin());
  const pending = hackathons.filter((h) => h.visibility === "PENDING");
  const published = hackathons.filter((h) => h.visibility === "PUBLISHED");
  const hidden = hackathons.filter((h) => h.visibility === "HIDDEN");

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6">
      <header>
        <Eyebrow>Admin</Eyebrow>
        <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight">Hackathons</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Open hackathons are imported daily from Devfolio, Unstop and Devpost. Imports from auto-published sources
          go live straight away; the rest wait below for you to publish or hide. Hidden ones stay hidden on later
          syncs.
        </p>
      </header>

      <SyncButton />

      <Group
        title="Pending review"
        rows={pending}
        empty="Nothing waiting for review."
        action={
          pending.length > 0 && (
            <AdminForm action={publishAllPendingAction} values={{}} label={`Publish all ${pending.length}`} />
          )
        }
      />

      <Group title="Published" rows={published} empty="No hackathons are live." />

      {hidden.length > 0 && <Group title="Hidden" rows={hidden} empty="" />}

      <details className="rounded-theme-lg border border-border bg-surface">
        <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-ink">Add a hackathon by hand</summary>
        <div className="px-1 pb-1">
          <HackathonForm />
        </div>
      </details>
    </main>
  );
}
