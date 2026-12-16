import { uploadResume } from "@/lib/blob";
import { RATE_LIMITS, checkRateLimit } from "@/lib/server/rate-limit";
import {
  checkResumeIntegrity,
  extractResumeText,
  extractSkillEvidenceFromResumeText,
} from "@/lib/resume-parser";
import type { SkillMatchEvidence } from "@/lib/resume-matcher";

const MAX_RESUME_BYTES = 5 * 1024 * 1024;
const EXTRACT_TIMEOUT_MS = 20_000;

/**
 * True when the bytes are a PDF. The browser-supplied MIME type and the
 * filename are both attacker-controlled, so the decision is made on the
 * content: a PDF starts with "%PDF-" (allowing a little leading junk, which
 * PDF readers tolerate in the first 1KB).
 */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`PDF extraction timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export type ResumeUploadResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      fileUrl: string;
      filename: string;
      extractedSkills: string[];
      skillEvidence: SkillMatchEvidence[];
      usedOcr: boolean;
    };

// Shared by the onboarding resume step and the post-onboarding re-upload
// flow (app/(protected)/profile/resume): validate, extract text (pdf-parse,
// falling back to OCR for scanned files -- see lib/resume-parser.ts), run
// the integrity check, extract skills, then upload to blob storage. Doesn't
// touch the database -- callers decide what to do with the result (create
// an EvidenceRecord, make it the active resume, etc).
export async function processResumeUpload(userId: string, file: File): Promise<ResumeUploadResult> {
  if (file.size === 0) {
    return { ok: false, reason: "Please upload a resume to continue." };
  }
  if (file.size > MAX_RESUME_BYTES) {
    return { ok: false, reason: "Resume must be 5MB or smaller." };
  }
  if (file.type && file.type !== "application/pdf") {
    return { ok: false, reason: "Resume must be a PDF file." };
  }
  const limit = await checkRateLimit(RATE_LIMITS.upload, `u:${userId}`);
  if (!limit.allowed) {
    return { ok: false, reason: "Too many uploads. Please wait a minute and try again." };
  }

  let text: string;
  let usedOcr: boolean;
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!looksLikePdf(buffer)) {
      return { ok: false, reason: "Resume must be a PDF file." };
    }
    const result = await withTimeout(extractResumeText(buffer, file.name), EXTRACT_TIMEOUT_MS);
    text = result.text;
    usedOcr = result.usedOcr;
    if (result.ocrError) {
      console.error("OCR fallback failed:", result.ocrError);
    }
  } catch (err) {
    console.error("extractResumeText failed:", err);
    return {
      ok: false,
      reason: "Couldn't read that PDF. Try a different file, or continue manually instead.",
    };
  }

  const integrity = checkResumeIntegrity(text);
  if (!integrity.passed) {
    return { ok: false, reason: integrity.reason! };
  }

  const skillEvidence = await extractSkillEvidenceFromResumeText(text);
  const extractedSkills = skillEvidence.map((e) => e.slug);

  try {
    const fileUrl = await uploadResume(userId, file);
    return { ok: true, fileUrl, filename: file.name, extractedSkills, skillEvidence, usedOcr };
  } catch (err) {
    console.error("uploadResume failed:", err);
    return { ok: false, reason: "Something went wrong uploading your resume. Please try again." };
  }
}
