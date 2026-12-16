// What can go wrong when connecting GitHub, and what to tell the user. No
// server imports, so client components can use it too.

export const GITHUB_ERRORS = {
  not_configured: "GitHub isn't configured on this server, so accounts can't be connected yet. Everything else works without it.",
  denied: "You didn't approve access on GitHub, so nothing was connected. Connect again whenever you like.",
  state_mismatch: "That GitHub sign-in link expired or didn't start from this browser. Try connecting again.",
  exchange_failed: "GitHub didn't confirm the connection. Wait a minute, then try connecting again.",
  account_taken: "That GitHub account is already connected to another SkillGrid profile.",
} as const;

export type GithubErrorReason = keyof typeof GITHUB_ERRORS;

export function isGithubErrorReason(value: unknown): value is GithubErrorReason {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(GITHUB_ERRORS, value);
}

// The places "Connect GitHub" appears. An allowlist rather than "starts with
// /", since it drives a server-side redirect (//evil.example starts with / too).
export const RETURN_TO_ALLOWLIST = ["/dashboard", "/profile", "/onboarding"] as const;
export type GithubReturnTo = (typeof RETURN_TO_ALLOWLIST)[number];

export function sanitizeReturnTo(value: string | null | undefined, fallback: GithubReturnTo = "/profile"): GithubReturnTo {
  return (RETURN_TO_ALLOWLIST as readonly string[]).includes(value ?? "") ? (value as GithubReturnTo) : fallback;
}
