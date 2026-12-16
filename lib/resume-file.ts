// Checks on an uploaded resume before anything is stored. Pure, and shared
// with the browser so the form warns with the same words the server uses.

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

export const RESUME_FILE_ERRORS = {
  missing: "Choose a resume to upload.",
  tooLarge: "Resume must be 5MB or smaller. Export a smaller PDF and try again.",
  notPdf: "Resume must be a PDF file. Save or export it as a PDF and choose it again.",
} as const;

/** Size and claimed type, checkable in the browser. Null when fine. */
export function resumeFileError(file: { size: number; type: string }): string | null {
  if (file.size === 0) return RESUME_FILE_ERRORS.missing;
  if (file.size > MAX_RESUME_BYTES) return RESUME_FILE_ERRORS.tooLarge;
  if (file.type && file.type !== "application/pdf") return RESUME_FILE_ERRORS.notPdf;
  return null;
}

/**
 * True when the bytes are a PDF. The browser-supplied MIME type and the
 * filename are both attacker-controlled, so the decision is made on the
 * content: a PDF starts with "%PDF-" (allowing a little leading junk, which
 * PDF readers tolerate in the first 1KB).
 */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
}
