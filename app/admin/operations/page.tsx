import type { Metadata } from "next";

import { Empty, Eyebrow, SectionCard, StatCard } from "@/app/ui/primitives";
import { queueStats } from "@/lib/jobs/queue";
import { prisma } from "@/lib/prisma";

import { retryJobAction } from "./actions";

export const metadata: Metadata = { title: "SkillGrid – Operations" };

const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "medium" });

function age(ms: number | null): string {
  if (ms === null) return "none";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 3_600_000)}h`;
}

// Access is enforced by app/admin/layout.tsx (404 for non-admins).
export default async function OperationsPage() {
  const [stats, dead, logs, byType] = await Promise.all([
    queueStats(),
    prisma.job.findMany({
      where: { status: "DEAD" },
      orderBy: { updatedAt: "desc" },
      take: 25,
      select: { id: true, type: true, attempts: true, lastError: true, updatedAt: true },
    }),
    prisma.auditLog.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { id: true, action: true, entityType: true, entityId: true, createdAt: true, actor: { select: { name: true } } },
    }),
    prisma.job.groupBy({ by: ["type"], where: { status: { in: ["PENDING", "RUNNING"] } }, _count: { _all: true } }),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <header>
        <Eyebrow>Admin</Eyebrow>
        <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-ink">Operations</h1>
        <p className="mt-2 text-sm text-ink-muted">Background job queue health, dead-lettered jobs and the audit trail.</p>
      </header>

      <section aria-label="Queue" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Pending" value={stats.PENDING} hint={`oldest due: ${age(stats.oldestPendingAgeMs)}`} />
        <StatCard label="Running" value={stats.RUNNING} />
        <StatCard label="Dead" value={stats.DEAD} hint="exhausted retries" />
        <StatCard label="Succeeded" value={stats.SUCCEEDED} hint="kept 14 days" />
      </section>

      {byType.length > 0 && (
        <p className="font-mono text-xs text-ink-muted">
          In flight: {byType.map((t) => `${t.type} ×${t._count._all}`).join(" · ")}
        </p>
      )}

      <SectionCard title="Dead-lettered jobs">
        {dead.length === 0 ? (
          <Empty message="No dead jobs." />
        ) : (
          <ul className="-my-3 divide-y divide-border">
            {dead.map((j) => (
              <li key={j.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-mono text-sm text-ink">
                    {j.type} <span className="text-ink-muted">· {j.attempts} attempts · {fmt.format(j.updatedAt)}</span>
                  </p>
                  <p className="truncate text-xs text-danger">{j.lastError}</p>
                </div>
                <form action={retryJobAction}>
                  <input type="hidden" name="id" value={j.id} />
                  <button type="submit" className="rounded-theme-sm border border-border-strong px-2.5 py-1 text-xs font-semibold text-ink hover:bg-surface-alt">
                    Retry
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Recent audit log">
        {logs.length === 0 ? (
          <Empty message="Nothing recorded yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="py-2 font-medium">When</th>
                  <th className="py-2 font-medium">Actor</th>
                  <th className="py-2 font-medium">Action</th>
                  <th className="py-2 font-medium">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 font-mono text-xs text-ink-muted">{fmt.format(l.createdAt)}</td>
                    <td className="py-2 text-ink">{l.actor?.name ?? "system"}</td>
                    <td className="py-2 font-mono text-xs text-ink">{l.action}</td>
                    <td className="py-2 font-mono text-xs text-ink-muted">
                      {l.entityType}:{l.entityId.slice(0, 12)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </main>
  );
}
