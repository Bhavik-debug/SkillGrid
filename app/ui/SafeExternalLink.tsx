import { safeHref } from "@/lib/schemas/url";

// The only way user-supplied links are rendered. Anything that isn't a plain
// http(s) URL is shown as text, and links can't reach back into our page or
// pass on search ranking.
export function SafeExternalLink({ href, children, className = "" }: { href: string; children?: React.ReactNode; className?: string }) {
  const safe = safeHref(href);
  if (!safe) return <span className={className}>{children ?? href}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer nofollow ugc" className={className}>
      {children ?? safe.replace(/^https?:\/\//, "").replace(/\/$/, "")}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
