// Deployment configuration in one place: who may sign in, what the community
// is called, and which optional integrations are switched on. Read at call
// time (not module load) so tests and scripts can change the environment.
//
// Server only. Pages pass the few public values (orgName, flags) down as props.

const DEFAULT_ORG = "Thapar Institute of Engineering & Technology";

/** Full community name, e.g. for the landing page and legal text. */
export function orgName(): string {
  return process.env.ORG_NAME?.trim() || DEFAULT_ORG;
}

/** Short form used inside sentences ("Thapar students"). */
export function orgShortName(): string {
  return process.env.ORG_SHORT_NAME?.trim() || (process.env.ORG_NAME?.trim() ? orgName() : "Thapar");
}

/**
 * Email domains allowed to sign in. ALLOWED_EMAIL_DOMAINS is a comma-separated
 * list; the older single-value ALLOWED_EMAIL_DOMAIN still works. Empty = any.
 */
export function allowedEmailDomains(): string[] {
  return (process.env.ALLOWED_EMAIL_DOMAINS || process.env.ALLOWED_EMAIL_DOMAIN || "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

export function isEmailAllowed(email: string | null | undefined, domains = allowedEmailDomains()): boolean {
  if (domains.length === 0) return true;
  const at = email?.lastIndexOf("@") ?? -1;
  return at > 0 && domains.includes(email!.slice(at + 1).toLowerCase());
}

const set = (...names: string[]) => names.every((n) => Boolean(process.env[n]?.trim()));

export type Integration = "google" | "github" | "resumeStorage" | "ocr" | "llm" | "email" | "redis" | "cron";

/** Directory for resume files when Vercel Blob isn't configured; null when nothing is. */
export function resumeStorageDir(): string | null {
  const dir = process.env.RESUME_STORAGE_DIR?.trim();
  if (dir) return dir;
  // A disk default is right for development. In production it would silently
  // lose files on an ephemeral filesystem, so it has to be chosen.
  return process.env.NODE_ENV === "production" ? null : ".data/resumes";
}

/** On/off flags only -- never the values. Safe to expose to admins and /api/v1/ready. */
export function integrations(): Record<Integration, boolean> {
  return {
    google: set("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"),
    github: githubConfigured(),
    resumeStorage: set("BLOB_READ_WRITE_TOKEN") || resumeStorageDir() !== null,
    ocr: set("OCR_SPACE_API_KEY"),
    llm: set("OPENROUTER_API_KEY"),
    email: set("RESEND_API_KEY", "EMAIL_FROM"),
    redis: set("REDIS_URL"),
    cron: set("CRON_SECRET"),
  };
}

export function githubConfigured(): boolean {
  return set("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "AUTH_URL");
}

/** Demo sign-in page: needs an explicit flag and can never be on in production. */
export function demoLoginEnabled(): boolean {
  return process.env.DEMO_LOGIN === "true" && process.env.NODE_ENV !== "production";
}

const OFF_MEANS: Partial<Record<Integration, string>> = {
  google: "nobody can sign in with Google",
  github: "the Connect GitHub button says it isn't configured",
  resumeStorage: "resume upload is refused with an explanation (set BLOB_READ_WRITE_TOKEN or RESUME_STORAGE_DIR)",
  ocr: "scanned resumes can't be read",
  llm: "project ideas are matched by keyword",
  email: "notifications are in-app only",
  redis: "rate limits and cache are per process",
  cron: "cron routes refuse every request; run `npm run worker` instead",
};

/** Problems that must stop the server, and integrations that are merely off. */
export function checkConfig(): { errors: string[]; disabled: { name: Integration; effect: string }[] } {
  const errors: string[] = [];
  if (!set("DATABASE_URL")) errors.push("DATABASE_URL is not set.");
  else if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL!.trim())) errors.push("DATABASE_URL must be a postgresql:// URL.");
  if (!set("AUTH_SECRET") && !set("NEXTAUTH_SECRET")) errors.push("AUTH_SECRET is not set. Generate one with: openssl rand -base64 32");
  if (set("AUTH_URL")) {
    try {
      new URL(process.env.AUTH_URL!);
    } catch {
      errors.push("AUTH_URL is not a valid URL.");
    }
  }
  if (process.env.DEMO_LOGIN === "true" && process.env.NODE_ENV === "production") {
    errors.push("DEMO_LOGIN must not be set in production.");
  }
  const flags = integrations();
  const disabled = (Object.keys(flags) as Integration[])
    .filter((k) => !flags[k])
    .map((name) => ({ name, effect: OFF_MEANS[name] ?? "unavailable" }));
  return { errors, disabled };
}
