// Transactional email through Resend's HTTP API (resend.com). Optional: with
// no RESEND_API_KEY/EMAIL_FROM configured, sends are skipped and logged, and
// in-app notifications still work. Called only from the job worker, so a
// slow or failing provider is retried with backoff and never blocks a request.

import { logger } from "@/lib/server/logger";

export class EmailError extends Error {}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(msg: { to: string; subject: string; text: string }): Promise<"sent" | "skipped"> {
  if (!emailConfigured()) {
    logger.info("email skipped: provider not configured", { subject: msg.subject });
    return "skipped";
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [msg.to], subject: msg.subject, text: msg.text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new EmailError(`Email provider answered HTTP ${res.status}`);
  return "sent";
}
