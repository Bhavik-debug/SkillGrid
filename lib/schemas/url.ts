// The one rule for links people add to their profile. Shared by the form
// (inline validation), the server actions and the API. The database repeats
// the scheme check as a CHECK constraint (profiles_project_links_http_check).

import { z } from "zod";

export const MAX_PROJECT_LINKS = 3;
export const MAX_URL_LENGTH = 300;

const INVALID = "Enter a full link, like https://github.com/you/project.";

/**
 * An absolute http(s) URL, trimmed and normalised (lower-case scheme and
 * host). Everything else -- javascript:, data:, relative paths, links with
 * embedded credentials -- is rejected. The value stored is the parser's own
 * serialisation, so a browser can't read it differently than we did.
 */
export const httpUrl = z
  .string()
  .trim()
  .min(1, INVALID)
  .max(MAX_URL_LENGTH, `Links can be at most ${MAX_URL_LENGTH} characters.`)
  .transform((raw, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
      return z.NEVER;
    };
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return fail(INVALID);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return fail("Only http and https links are allowed.");
    if (url.username || url.password) return fail("Links can't contain a username or password.");
    if (!url.hostname.includes(".") || url.hostname.endsWith(".")) return fail(INVALID);
    return url.toString();
  });

/** Project links: blanks dropped, duplicates merged, at most three. */
export const projectLinks = z
  .array(z.string())
  .max(20)
  .transform((links) => links.map((l) => l.trim()).filter(Boolean))
  .pipe(z.array(httpUrl).max(MAX_PROJECT_LINKS, `You can add up to ${MAX_PROJECT_LINKS} project links.`))
  .transform((links) => [...new Set(links)]);

/** Message to show under a link field, or null when it is fine (an empty field is fine). */
export function projectLinkError(value: string): string | null {
  if (!value.trim()) return null;
  const r = httpUrl.safeParse(value);
  return r.success ? null : r.error.issues[0].message;
}

/** For rendering: the URL if it is safe to put in an href, otherwise null. */
export function safeHref(value: string): string | null {
  const r = httpUrl.safeParse(value);
  return r.success ? r.data : null;
}
