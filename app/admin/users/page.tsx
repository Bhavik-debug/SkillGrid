import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Empty, Eyebrow, Pill, PrimaryButton } from "@/app/ui/primitives";
import { getAdminUser } from "@/lib/admin";
import { listUsers, type AdminUserRow } from "@/lib/admin-users";
import { requireAdmin } from "@/lib/server/authz";

import { AdminForm } from "../AdminForm";
import { updateUserAction } from "./actions";

export const metadata: Metadata = { title: "Users" };

const FILTERS = { all: "Everyone", admins: "Admins", suspended: "Suspended" } as const;
type Filter = keyof typeof FILTERS;

const dateFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });
const inputClass = "rounded-theme-sm border border-border-strong bg-surface px-2.5 py-1.5 text-sm text-ink";

function UserItem({ u, isMe }: { u: AdminUserRow; isMe: boolean }) {
  const name = u.name ?? u.email ?? "Unnamed user";
  return (
    <li className="flex flex-col gap-3 rounded-theme-lg border border-border bg-surface px-5 py-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-ink">
            {u.profile?.onboardingCompletedAt && !u.suspendedAt ? (
              <Link href={`/developers/${u.id}`} className="hover:text-trust">
                {name}
              </Link>
            ) : (
              name
            )}
          </h2>
          {u.role === "ADMIN" && <Pill tone="trust">Admin</Pill>}
          {u.suspendedAt && <Pill tone="warm">Suspended</Pill>}
          {u.isDemo && <Pill>Demo</Pill>}
        </div>
        <p className="mt-1 break-words text-sm text-ink-muted">
          {u.email} · joined {dateFormat.format(u.createdAt)}
          {u.lastActiveAt && ` · last active ${dateFormat.format(u.lastActiveAt)}`}
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          {u.profile?.onboardingCompletedAt ? `score ${u.profile.evidenceScore}` : "onboarding not finished"} · {u._count.teamMemberships}{" "}
          {u._count.teamMemberships === 1 ? "team" : "teams"}
        </p>
        {u.suspendedReason && <p className="mt-1 text-sm text-ink">Reason: {u.suspendedReason}</p>}
      </div>
      {isMe ? (
        <p className="text-xs text-ink-muted">This is you. Another admin has to change your role.</p>
      ) : u.suspendedAt ? (
        <AdminForm action={updateUserAction} values={{ id: u.id, action: "reinstate" }} label="Reinstate" />
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          <AdminForm
            action={updateUserAction}
            values={{ id: u.id, action: "set_role", role: u.role === "ADMIN" ? "USER" : "ADMIN" }}
            label={u.role === "ADMIN" ? "Remove admin role" : "Make admin"}
          />
          {u.role !== "ADMIN" && (
            <AdminForm action={updateUserAction} values={{ id: u.id, action: "suspend" }} label="Suspend" danger>
              <input
                name="reason"
                required
                minLength={3}
                maxLength={300}
                aria-label={`Reason for suspending ${name}`}
                placeholder="Reason"
                className={`${inputClass} py-1 text-xs`}
              />
            </AdminForm>
          )}
        </div>
      )}
    </li>
  );
}

// Access is enforced by app/admin/layout.tsx, re-checked here and in the service.
export default async function AdminUsersPage({ searchParams }: PageProps<"/admin/users">) {
  if (!(await getAdminUser())) notFound();
  const admin = await requireAdmin();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(sp.q).slice(0, 100);
  const filter = (one(sp.filter) in FILTERS ? one(sp.filter) : "all") as Filter;
  const { items, nextCursor } = await listUsers(admin, { q, filter, cursor: one(sp.cursor) || null });

  const next = new URLSearchParams({ ...(q ? { q } : {}), ...(filter !== "all" ? { filter } : {}), ...(nextCursor ? { cursor: nextCursor } : {}) });

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <header>
        <Eyebrow>Admin</Eyebrow>
        <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight">Users</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Suspending signs someone out everywhere and hides their profile. Their teams and evidence stay. Every change is in the audit log.
        </p>
      </header>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-theme-lg border border-border bg-surface p-4">
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs font-medium text-ink">
          Name or email
          <input name="q" defaultValue={q} maxLength={100} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-ink">
          Show
          <select name="filter" defaultValue={filter} className={inputClass}>
            {Object.entries(FILTERS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <PrimaryButton type="submit" className="px-4 py-2 text-xs">
          Search
        </PrimaryButton>
      </form>

      {items.length === 0 ? (
        <Empty message="No users match." />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((u) => (
            <UserItem key={u.id} u={u} isMe={u.id === admin.id} />
          ))}
        </ul>
      )}
      {nextCursor && (
        <Link href={`/admin/users?${next}`} className="w-fit font-mono text-sm text-ink-muted hover:text-trust">
          Next page →
        </Link>
      )}
    </main>
  );
}
