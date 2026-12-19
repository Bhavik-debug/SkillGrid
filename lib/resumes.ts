// Resumes: upload, background extraction, and which one is active.
//
// Upload only checks and stores the file, then queues "resume.extract" in the
// same transaction as the Resume row, so the request returns at once and a
// slow or failing PDF can't take it down. The job reads the text, checks it
// is a resume, matches skills deterministically (no LLM involved) and writes
// the RESUME EvidenceRecord that scoring reads.

import { randomUUID } from "node:crypto";

import type { Prisma, Resume } from "@prisma/client";

import { PermanentJobError } from "@/lib/jobs/core";
import type { JobRun } from "@/lib/jobs/handlers";
import { enqueue } from "@/lib/jobs/queue";
import { ocrConfigured } from "@/lib/ocr";
import { prisma } from "@/lib/prisma";
import { RESUME_FILE_ERRORS, looksLikePdf, resumeFileError } from "@/lib/resume-file";
import { RESUME_EXTRACTOR_VERSION } from "@/lib/resume-matcher";
import { EncryptedPdfError, UnreadablePdfError, checkResumeIntegrity, extractResumeText, extractSkillEvidence } from "@/lib/resume-parser";
import { AppError, conflict, notFound } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { RATE_LIMITS, enforceRateLimit } from "@/lib/server/rate-limit";
import { currentContext, shortRef } from "@/lib/server/request-context";
import { findSkillNames } from "@/lib/skill-catalog";
import { resumeEvidenceFromPayload } from "@/lib/skill-grid";
import { recomputeUserScoresSafely } from "@/lib/skill-score";
import { StoredFileMissingError, resumeStore, storeFor } from "@/lib/storage";

const EXTRACT_TIMEOUT_MS = 40_000;
export const MAX_RESUMES = 10;

export type ResumeView = {
  id: string;
  filename: string;
  uploadedAt: string;
  status: "PENDING" | "PROCESSING" | "DONE" | "FAILED";
  error: string | null;
  /** Quote this when reporting a failure. */
  reference: string;
  usedOcr: boolean;
  active: boolean;
  skills: { slug: string; name: string; impliedBy: string | null }[];
};

function invalid(message: string): AppError {
  return new AppError("VALIDATION_FAILED", message);
}

/** Checks and stores the file, and queues its extraction. Returns the new resume's id. */
export async function uploadResume(userId: string, file: File): Promise<{ id: string }> {
  const problem = resumeFileError(file);
  if (problem) throw invalid(problem);
  await enforceRateLimit(RATE_LIMITS.upload, `u:${userId}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLikePdf(bytes)) throw invalid(RESUME_FILE_ERRORS.notPdf);
  if ((await prisma.resume.count({ where: { userId } })) >= MAX_RESUMES) {
    throw conflict(`You can keep up to ${MAX_RESUMES} resumes. Delete one you no longer need first.`);
  }

  const store = resumeStore();
  const id = randomUUID();
  const filename = file.name.replace(/[^\p{L}\p{N} _.()-]/gu, "_").slice(-120) || "resume.pdf";
  const storageKey = await store.put(`resumes/${userId}/${id}.pdf`, bytes);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.resume.create({
        data: { id, userId, filename, storageKey, sizeBytes: file.size, requestId: currentContext()?.requestId },
      });
      await enqueue(tx, "resume.extract", { resumeId: id }, { dedupeKey: `resume:${id}`, maxAttempts: 3 });
    });
  } catch (err) {
    // Don't leave a file nothing points to.
    await store.remove(storageKey).catch((e) => logger.warn("could not remove orphaned resume file", { err: e }));
    throw err;
  }
  return { id };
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

/** The file itself is the problem: retrying won't help, and the user can fix it. */
class RejectedResume extends Error {}

async function readResume(resume: Resume) {
  let bytes: Buffer;
  try {
    bytes = await storeFor(resume.storageKey).get(resume.storageKey);
  } catch (err) {
    if (err instanceof StoredFileMissingError) throw new RejectedResume("The uploaded file is no longer available. Upload it again.");
    throw err;
  }
  try {
    const text = await withTimeout(extractResumeText(bytes, resume.filename), EXTRACT_TIMEOUT_MS);
    if (text.ocrError) logger.warn("resume OCR unavailable", { resumeId: resume.id, reason: text.ocrError });
    if (text.scanned) {
      // Say what is actually wrong, not that it "has too little text".
      throw new RejectedResume(
        ocrConfigured()
          ? "This PDF is a scan and its text couldn't be recognised. Export it from the original document and upload that."
          : "This PDF is a scan (images without text), and this server can't read scans yet. Export it from the original document and upload that.",
      );
    }
    const integrity = checkResumeIntegrity(text.pages.join("\n"));
    if (!integrity.passed) throw new RejectedResume(integrity.reason);
    return { evidence: await extractSkillEvidence(text.pages), usedOcr: text.usedOcr };
  } catch (err) {
    if (err instanceof EncryptedPdfError) throw new RejectedResume("That PDF is password-protected. Export it without a password and upload it again.");
    if (err instanceof UnreadablePdfError) throw new RejectedResume("That PDF is damaged and couldn't be read. Export it again from the original document.");
    throw err;
  }
}

/** Handler of the "resume.extract" job. Safe to run twice. */
export async function extractResume(resumeId: string, run: JobRun): Promise<string> {
  const resume = await prisma.resume.findUnique({ where: { id: resumeId } });
  if (!resume) return "gone"; // deleted while queued
  if (resume.status === "DONE") return "already done";
  await prisma.resume.update({ where: { id: resumeId }, data: { status: "PROCESSING", error: null } });

  let result: Awaited<ReturnType<typeof readResume>>;
  try {
    result = await readResume(resume);
  } catch (err) {
    const rejected = err instanceof RejectedResume;
    if (rejected || run.attempt >= run.maxAttempts) {
      await prisma.resume.updateMany({
        where: { id: resumeId },
        data: {
          status: "FAILED",
          processedAt: new Date(),
          error: rejected ? err.message : "We couldn't process this file. Try again, and quote the reference if it keeps failing.",
        },
      });
      if (rejected) return `rejected: ${err.message}`;
      throw new PermanentJobError(err instanceof Error ? err.message : String(err));
    }
    await prisma.resume.updateMany({ where: { id: resumeId }, data: { status: "PENDING" } });
    throw err;
  }

  const { evidence, usedOcr } = result;
  const saved = await prisma.$transaction(async (tx) => {
    // Lock the row: a reaped duplicate of this job must not write evidence twice.
    const [row] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text FROM resumes WHERE id = ${resumeId} FOR UPDATE`;
    if (!row || row.status === "DONE") return false;
    const payload = {
      filename: resume.filename,
      resumeId,
      status: "parsed",
      extractorVersion: RESUME_EXTRACTOR_VERSION,
      extractedSkills: evidence.map((e) => e.slug),
      skillEvidence: evidence,
      usedOcr,
    };
    const record = await tx.evidenceRecord.create({
      data: { userId: resume.userId, source: "RESUME", payload: payload as Prisma.InputJsonValue },
    });
    await tx.resume.update({
      where: { id: resumeId },
      data: { status: "DONE", processedAt: new Date(), skillsFound: evidence.length, usedOcr, evidenceId: record.id, error: null },
    });
    // The newest upload becomes the active one, unless a newer one already finished.
    const newer = await tx.resume.count({ where: { userId: resume.userId, status: "DONE", createdAt: { gt: resume.createdAt } } });
    if (newer === 0) {
      await tx.profile.upsert({
        where: { userId: resume.userId },
        create: { userId: resume.userId, activeResumeId: record.id },
        update: { activeResumeId: record.id },
      });
    }
    return true;
  });
  if (saved) await recomputeUserScoresSafely(resume.userId, "RESUME_CHANGED");
  return `${evidence.length} skills`;
}

/** Puts a failed extraction back in the queue. */
export async function retryResume(userId: string, resumeId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.resume.updateMany({
      where: { id: resumeId, userId, status: "FAILED" },
      data: { status: "PENDING", error: null, requestId: currentContext()?.requestId },
    });
    if (count === 0) throw notFound("That resume doesn't exist or isn't waiting for a retry.");
    await enqueue(tx, "resume.extract", { resumeId }, { dedupeKey: `resume:${resumeId}`, maxAttempts: 3 });
  });
}

/** Makes an earlier resume the one evidence is read from. */
export async function activateResume(userId: string, resumeId: string): Promise<void> {
  const resume = await prisma.resume.findFirst({ where: { id: resumeId, userId }, select: { status: true, evidenceId: true } });
  if (!resume) throw notFound("That resume could not be found.");
  if (resume.status !== "DONE" || !resume.evidenceId) throw conflict("That resume hasn't been read successfully, so it can't be made current.");
  await prisma.profile.update({ where: { userId }, data: { activeResumeId: resume.evidenceId } });
  await recomputeUserScoresSafely(userId, "RESUME_CHANGED");
}

/** Deletes the file, its evidence and, when it was active, falls back to the newest remaining one. */
export async function deleteResume(userId: string, resumeId: string): Promise<void> {
  const resume = await prisma.resume.findFirst({ where: { id: resumeId, userId } });
  if (!resume) throw notFound("That resume could not be found.");
  await prisma.$transaction(async (tx) => {
    await tx.resume.delete({ where: { id: resumeId } });
    if (!resume.evidenceId) return;
    await tx.evidenceRecord.deleteMany({ where: { id: resume.evidenceId, userId } });
    const next = await tx.resume.findFirst({ where: { userId, status: "DONE" }, orderBy: { createdAt: "desc" }, select: { evidenceId: true } });
    await tx.profile.updateMany({ where: { userId, activeResumeId: resume.evidenceId }, data: { activeResumeId: next?.evidenceId ?? null } });
  });
  await removeStoredFiles([resume.storageKey]);
  await recomputeUserScoresSafely(userId, "RESUME_CHANGED");
}

/** Best effort: the database no longer points at these files, so a failure is logged, not surfaced. */
export async function removeStoredFiles(keys: readonly string[]): Promise<void> {
  for (const key of keys.filter(Boolean)) {
    try {
      await storeFor(key).remove(key);
    } catch (err) {
      logger.error("stored resume file could not be deleted", { key, err });
    }
  }
}

export async function listResumes(userId: string): Promise<ResumeView[]> {
  const [rows, profile] = await Promise.all([
    prisma.resume.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.profile.findUnique({ where: { userId }, select: { activeResumeId: true } }),
  ]);
  const records = await prisma.evidenceRecord.findMany({
    where: { userId, source: "RESUME", id: { in: rows.flatMap((r) => r.evidenceId ?? []) } },
    select: { id: true, payload: true },
  });
  const evidence = new Map(records.map((r) => [r.id, resumeEvidenceFromPayload(r.payload)]));
  const names = await findSkillNames([...new Set([...evidence.values()].flat().flatMap((e) => [e.slug, e.impliedBy ?? e.slug]))]);
  return rows.map((r) => ({
    id: r.id,
    filename: r.filename,
    uploadedAt: r.createdAt.toISOString(),
    status: r.status,
    error: r.error,
    reference: shortRef(r.requestId ?? r.id),
    usedOcr: r.usedOcr,
    active: r.evidenceId !== null && r.evidenceId === profile?.activeResumeId,
    skills: (evidence.get(r.evidenceId ?? "") ?? []).map((e) => ({
      slug: e.slug,
      name: names.get(e.slug) ?? e.slug,
      impliedBy: e.impliedBy ? (names.get(e.impliedBy) ?? e.impliedBy) : null,
    })),
  }));
}

export async function getResume(userId: string, resumeId: string): Promise<ResumeView> {
  const found = (await listResumes(userId)).find((r) => r.id === resumeId);
  if (!found) throw notFound("That resume could not be found.");
  return found;
}
