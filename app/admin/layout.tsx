import Link from "next/link";

import { pageAdmin } from "@/lib/server/page";

const LINKS = [
  { href: "/admin/skill-requests", label: "Skill requests" },
  { href: "/admin/hackathons", label: "Hackathons" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/feedback", label: "Feedback comments" },
  { href: "/admin/operations", label: "Operations" },
];

// Admin pages 404 for everyone without the ADMIN role -- not a redirect, so
// the route's existence isn't advertised. The role is read from the database.
// Each page calls pageAdmin() as well (lib/server/page.ts says why).
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await pageAdmin();
  return (
    <div className="bg-graph flex min-h-full flex-1 flex-col">
      <nav aria-label="Admin" className="border-b border-border bg-nav/95">
        <ul className="mx-auto flex max-w-5xl flex-wrap items-center gap-4 px-4 py-2.5 text-sm sm:px-6">
          <li>
            <Link href="/dashboard" className="font-display font-bold text-ink">
              SkillGrid admin
            </Link>
          </li>
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="text-ink-muted hover:text-ink">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </div>
  );
}
