import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Empty, Eyebrow, SecondaryButton } from "@/app/ui/primitives";
import { demoLoginEnabled } from "@/lib/config";
import { DEMO_PERSONAS } from "@/lib/demo";
import { prisma } from "@/lib/prisma";

import { signInAsDemo } from "./actions";

export const metadata: Metadata = { title: "Demo sign-in", robots: { index: false } };
export const dynamic = "force-dynamic";

// Local demos only. demoLoginEnabled() is false in every production build.
export default async function DemoPage() {
  if (!demoLoginEnabled()) notFound();
  const present = await prisma.user.findMany({
    where: { isDemo: true, email: { in: DEMO_PERSONAS.map((p) => p.email) } },
    select: { email: true },
  });
  const emails = new Set(present.map((p) => p.email));
  const personas = DEMO_PERSONAS.filter((p) => emails.has(p.email));

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-12 sm:px-6">
      <header>
        <Eyebrow>Demo</Eyebrow>
        <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-ink">Sign in as a demo account</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Everyone here is made up, and so is their GitHub evidence. This page doesn&apos;t exist in production.
        </p>
      </header>
      {personas.length === 0 ? (
        <Empty message="There are no demo accounts in this database. Run npm run db:seed, or start everything with npm run demo." />
      ) : (
        <ul className="flex flex-col gap-3">
          {personas.map((p) => (
            <li
              key={p.email}
              className="flex flex-col gap-3 rounded-theme-lg border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="text-sm">
                <p className="font-semibold text-ink">{p.name}</p>
                <p className="text-ink-muted">{p.about}</p>
              </div>
              <form action={signInAsDemo.bind(null, p.email)} className="shrink-0">
                <SecondaryButton type="submit" aria-label={`Sign in as ${p.name}`}>
                  Sign in
                </SecondaryButton>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
