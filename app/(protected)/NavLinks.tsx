"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/hackathons", label: "Hackathons" },
  { href: "/dashboard/teammates", label: "Find teammates" },
  { href: "/dashboard/teams", label: "Find a team" },
  { href: "/teams", label: "My teams" },
  { href: "/invites", label: "Invites" },
  { href: "/notifications", label: "Inbox" },
  { href: "/profile", label: "Profile" },
];

function isActive(pathname: string, href: string) {
  // /dashboard/teammates and /dashboard/teams have links of their own.
  if (href === "/dashboard") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Active state is drawn as a filled evidence cell under the label, so the
// nav speaks the same visual language as the grid.
// `pendingInvites` is counted on the server (NavBar) and shown next to "Invites".
export function NavLinks({
  className = "",
  pendingInvites = 0,
  unread = 0,
}: {
  className?: string;
  pendingInvites?: number;
  unread?: number;
}) {
  const pathname = usePathname() ?? "";

  return (
    <nav aria-label="Main" className={className}>
      <ul className="flex flex-wrap items-center gap-1">
        {LINKS.map(({ href, label }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center gap-1.5 whitespace-nowrap rounded-theme-sm px-2 py-1.5 text-sm font-medium transition-colors ${
                  active ? "text-ink" : "text-ink-muted hover:bg-white/10 hover:text-ink"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-[2px] transition-colors ${
                    active ? "bg-trust" : "border border-border-strong"
                  }`}
                />
                {label}
                {href === "/invites" && pendingInvites > 0 && (
                  <span className="rounded-theme-sm bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-on-accent">
                    {pendingInvites}
                    <span className="sr-only"> pending</span>
                  </span>
                )}
                {href === "/notifications" && unread > 0 && (
                  <span className="rounded-theme-sm bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-on-accent">
                    {unread > 99 ? "99+" : unread}
                    <span className="sr-only"> unread</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
