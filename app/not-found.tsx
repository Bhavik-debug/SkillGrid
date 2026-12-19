import type { Metadata } from "next";
import { connection } from "next/server";

import { StatusPage } from "@/app/ui/StatusPage";

export const metadata: Metadata = { title: "Page not found" };

export default async function NotFound() {
  // Rendered per request so its scripts carry the CSP nonce.
  await connection();
  return (
    <StatusPage eyebrow="404" title="We couldn't find that page">
      <p>The link may be old, or what it pointed to has been removed.</p>
    </StatusPage>
  );
}
