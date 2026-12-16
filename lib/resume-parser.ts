import type { PDFParse as PDFParseType } from "pdf-parse";

import { extractTextViaOcr, OcrError } from "@/lib/ocr";
import { extractResumeEvidence, type SkillMatchEvidence } from "@/lib/resume-matcher";
import { getCatalog } from "@/lib/skill-catalog";

// pdfjs-dist (under pdf-parse) touches browser globals like DOMMatrix at
// module load, which Node doesn't provide. pdf-parse/worker polyfills
// them from @napi-rs/canvas, so it must be imported first. Both are
// loaded lazily: this module sits in the import graph of every onboarding
// server action, and a top-level import would crash unrelated actions
// (e.g. picking a skill category) whenever the polyfill isn't in place.
let pdfParsePromise: Promise<typeof PDFParseType> | null = null;

function loadPdfParse(): Promise<typeof PDFParseType> {
  pdfParsePromise ??= (async () => {
    const { getData } = await import("pdf-parse/worker");
    const { PDFParse } = await import("pdf-parse");
    PDFParse.setWorker(getData());
    return PDFParse;
  })().catch((err) => {
    pdfParsePromise = null;
    throw err;
  });
  return pdfParsePromise;
}

/** The PDF needs a password to open. */
export class EncryptedPdfError extends Error {
  constructor() {
    super("PDF is password-protected.");
    this.name = "EncryptedPdfError";
  }
}

/** The bytes start like a PDF but can't be parsed as one. */
export class UnreadablePdfError extends Error {
  constructor(cause: unknown) {
    super("PDF could not be parsed.", { cause });
    this.name = "UnreadablePdfError";
  }
}

/** Text of each page, in order. */
export async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  const PDFParse = await loadPdfParse();
  // pdfjs takes ownership of the array it is given, so hand it a copy.
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const result = await parser.getText();
    return result.pages.map((p) => p.text);
  } catch (err) {
    const name = (err as Error)?.name ?? "";
    if (name === "PasswordException") throw new EncryptedPdfError();
    if (name === "InvalidPDFException" || name === "FormatError") throw new UnreadablePdfError(err);
    throw err;
  } finally {
    await parser.destroy();
  }
}

// A scanned/image-only resume has no embedded text layer, so pdf-parse
// returns little or nothing -- that's the signal to fall back to OCR
// rather than immediately failing the integrity check. Below this
// length isn't necessarily a real resume either, but it's cheap enough
// to let OCR have a look before giving up.
const OCR_FALLBACK_THRESHOLD = 40;

export type ResumeTextResult = { pages: string[]; usedOcr: boolean; ocrError?: string; /** No text layer, and OCR didn't help. */ scanned?: boolean };

export async function extractResumeText(buffer: Buffer, filename: string): Promise<ResumeTextResult> {
  const pages = await extractPdfPages(buffer);
  if (pages.join("\n").trim().length >= OCR_FALLBACK_THRESHOLD) {
    return { pages, usedOcr: false };
  }

  try {
    return { pages: [await extractTextViaOcr(buffer, filename)], usedOcr: true };
  } catch (err) {
    // Fall back to whatever pdf-parse found (likely nothing) so the
    // integrity check still runs and produces a normal rejection message,
    // rather than the OCR failure masking as an unrelated error.
    const message = err instanceof OcrError ? err.message : "OCR failed unexpectedly.";
    return { pages, usedOcr: false, ocrError: message, scanned: true };
  }
}

export type IntegrityCheckResult = { passed: boolean; reason?: string };

// Section 6 of the spec: a fast, blocking, rule-based classification --
// not full extraction -- so a non-resume upload gets caught before the
// user proceeds into the rest of onboarding.
const SECTION_HEADERS = [
  "experience",
  "education",
  "projects",
  "skills",
  "work experience",
  "objective",
  "summary",
];
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const PHONE_PATTERN = /(\+?\d[\d\s().-]{7,}\d)/;
const MIN_TEXT_LENGTH = 120;
const MAX_TEXT_LENGTH = 200_000; // guards against a 500-page dump

export function checkResumeIntegrity(text: string): IntegrityCheckResult {
  const normalized = text.trim();

  if (normalized.length < MIN_TEXT_LENGTH) {
    return { passed: false, reason: "The file has too little readable text to be a resume. Scanned or image-only PDFs need to be exported as text." };
  }
  if (normalized.length > MAX_TEXT_LENGTH) {
    return { passed: false, reason: "The file is too long to be a resume." };
  }

  const lower = normalized.toLowerCase();
  const hasSectionHeader = SECTION_HEADERS.some((header) => lower.includes(header));
  const hasEmail = EMAIL_PATTERN.test(normalized);
  const hasPhone = PHONE_PATTERN.test(normalized);

  if (!hasSectionHeader) {
    return { passed: false, reason: "This doesn't look like a resume — no resume-style sections found." };
  }
  if (!hasEmail && !hasPhone) {
    return { passed: false, reason: "This doesn't look like a resume — no contact information found." };
  }

  return { passed: true };
}

/**
 * The full parse: match the text against the whole skill catalog. Separate
 * from the integrity check, which only decides whether this is a resume.
 * Deterministic; matching rules live in lib/resume-matcher.ts.
 */
export async function extractSkillEvidence(pages: readonly string[]): Promise<SkillMatchEvidence[]> {
  return extractResumeEvidence(pages, await getCatalog());
}
