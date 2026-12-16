import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { drain } from "@/lib/jobs/worker";
import { prisma } from "@/lib/prisma";
import { MAX_RESUME_BYTES } from "@/lib/resume-file";
import { MAX_RESUMES, activateResume, deleteResume, listResumes, retryResume, uploadResume } from "@/lib/resumes";
import { explainUserScores } from "@/lib/skill-score";
import { storeFor } from "@/lib/storage";
import { RESUME_PAGES, makePdf } from "../helpers/pdf";
import { createUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const pdf = (bytes: Uint8Array, name = "resume.pdf", type = "application/pdf") => new File([new Uint8Array(bytes)], name, { type });
const good = (name?: string) => pdf(makePdf(RESUME_PAGES), name);

async function outcome(file: File) {
  const u = await createUser({ onboarded: true });
  await uploadResume(u.id, file);
  await drain();
  return (await listResumes(u.id))[0];
}

describe("resume pipeline (real parser, real queue, local disk)", () => {
  it("queues, reads, records page and snippet, scores, and becomes active", async () => {
    const u = await createUser({ onboarded: true });
    const { id } = await uploadResume(u.id, good());
    expect(await listResumes(u.id)).toMatchObject([{ id, status: "PENDING", active: false, skills: [] }]);

    expect(await drain()).toMatchObject({ claimed: 1, succeeded: 1 });
    const [r] = await listResumes(u.id);
    expect(r).toMatchObject({ status: "DONE", active: true, error: null, usedOcr: false });
    expect(r.skills.map((s) => s.slug)).toEqual(expect.arrayContaining(["react", "docker", "postgresql", "fastapi", "python"]));
    expect(r.skills.find((s) => s.slug === "python")?.impliedBy).toBe("FastAPI");

    const react = (await explainUserScores(u.id)).skills.find((s) => s.slug === "react")!;
    expect(react).toMatchObject({ score: 20, status: "supported" });
    const rows = await prisma.skillEvidence.findMany({ where: { userId: u.id, supersededAt: null, skill: { slug: "fastapi" } } });
    expect(rows).toEqual([expect.objectContaining({ source: "RESUME", detail: expect.objectContaining({ page: 2, snippet: expect.stringContaining("Study planner") }) })]);
  });

  it("explains a PDF that isn't a resume", async () => {
    const text = "This quarterly report covers soil moisture, rainfall and irrigation across nine districts in northern India during 2026.";
    expect(await outcome(pdf(makePdf([[text, text]])))).toMatchObject({ status: "FAILED", error: expect.stringContaining("doesn't look like a resume"), active: false });
  });

  it("explains a scan without text when OCR is off", async () => {
    expect(await outcome(pdf(makePdf([[]])))).toMatchObject({ status: "FAILED", error: expect.stringContaining("too little readable text") });
  });

  it("explains a password-protected PDF", async () => {
    expect(await outcome(pdf(makePdf(RESUME_PAGES, { encrypted: true })))).toMatchObject({ status: "FAILED", error: expect.stringContaining("password-protected") });
  });

  it("explains a damaged PDF", async () => {
    expect(await outcome(pdf(Buffer.from("%PDF-1.4\nthis is not a pdf at all")))).toMatchObject({ status: "FAILED", error: expect.stringContaining("damaged") });
  });

  it("refuses the wrong kind of file, an oversized one and an empty one before storing anything", async () => {
    const u = await createUser({ onboarded: true });
    await expect(uploadResume(u.id, pdf(Buffer.from("<html>"), "cv.pdf"))).rejects.toThrow(/must be a PDF/);
    await expect(uploadResume(u.id, pdf(Buffer.from("hi"), "cv.docx", "application/msword"))).rejects.toThrow(/must be a PDF/);
    await expect(uploadResume(u.id, pdf(new Uint8Array(MAX_RESUME_BYTES + 1)))).rejects.toThrow(/5MB or smaller/);
    await expect(uploadResume(u.id, pdf(new Uint8Array(0)))).rejects.toThrow(/Choose a resume/);
    expect(await prisma.resume.count()).toBe(0);
    expect(await prisma.job.count()).toBe(0);
  });

  it("stores the file under a generated name, whatever the upload is called", async () => {
    const u = await createUser({ onboarded: true });
    const { id } = await uploadResume(u.id, good("../../etc/<script>passwd.pdf"));
    const row = await prisma.resume.findUniqueOrThrow({ where: { id } });
    expect(row.storageKey).toMatch(new RegExp(`resumes/${u.id}/${id}\\.pdf$`));
    expect(row.filename).not.toMatch(/[<>/]/);
  });

  it("running the job twice writes evidence once", async () => {
    const u = await createUser({ onboarded: true });
    const { id } = await uploadResume(u.id, good());
    const { extractResume } = await import("@/lib/resumes");
    const run = { attempt: 1, maxAttempts: 3 };
    await Promise.all([extractResume(id, run), extractResume(id, run)]);
    await extractResume(id, run);
    expect(await prisma.evidenceRecord.count({ where: { userId: u.id, source: "RESUME" } })).toBe(1);
  });

  it("retries a storage failure, then fails with a reference the user can quote and retry", async () => {
    const u = await createUser({ onboarded: true });
    const { id } = await uploadResume(u.id, good());
    const key = (await prisma.resume.findUniqueOrThrow({ where: { id } })).storageKey;
    // A path that can't be a file makes the read fail for a reason other than "missing".
    await prisma.resume.update({ where: { id }, data: { storageKey: key.slice(0, key.lastIndexOf("/")) } });
    const { extractResume } = await import("@/lib/resumes");
    await expect(extractResume(id, { attempt: 1, maxAttempts: 3 })).rejects.toThrow();
    expect((await listResumes(u.id))[0].status).toBe("PENDING");
    await expect(extractResume(id, { attempt: 3, maxAttempts: 3 })).rejects.toThrow();
    expect((await listResumes(u.id))[0]).toMatchObject({ status: "FAILED", error: expect.stringContaining("quote the reference"), reference: expect.stringMatching(/^\w{8}$/) });

    await prisma.resume.update({ where: { id }, data: { storageKey: key } });
    await prisma.job.deleteMany();
    await retryResume(u.id, id);
    await drain();
    expect((await listResumes(u.id))[0].status).toBe("DONE");
  });

  it("switches between resumes, and deleting the active one falls back and removes the file", async () => {
    const u = await createUser({ onboarded: true });
    const first = await uploadResume(u.id, good("first.pdf"));
    await drain();
    const second = await uploadResume(u.id, pdf(makePdf([["Jane Doe jane@example.org", "Education: B.E. Computer Engineering, graduating in 2027", "Skills: Figma", "Summary: designer of student apps and posters for events"]]), "second.pdf"));
    await drain();
    const active = async () => (await listResumes(u.id)).find((r) => r.active)?.id;
    expect(await active()).toBe(second.id);

    await activateResume(u.id, first.id);
    expect(await active()).toBe(first.id);
    expect((await explainUserScores(u.id)).skills.map((s) => s.slug)).not.toContain("figma");

    const key = (await prisma.resume.findUniqueOrThrow({ where: { id: first.id } })).storageKey;
    await deleteResume(u.id, first.id);
    expect(await active()).toBe(second.id);
    expect((await explainUserScores(u.id)).skills.map((s) => s.slug)).toContain("figma");
    await expect(storeFor(key).get(key)).rejects.toThrow();
  });

  it("never touches someone else's resume", async () => {
    const [a, b] = [await createUser({ onboarded: true }), await createUser({ onboarded: true })];
    const { id } = await uploadResume(a.id, good());
    await drain();
    await expect(activateResume(b.id, id)).rejects.toThrow(/could not be found/);
    await expect(deleteResume(b.id, id)).rejects.toThrow(/could not be found/);
    await expect(retryResume(b.id, id)).rejects.toThrow();
    expect(await listResumes(a.id)).toHaveLength(1);
  });

  it("limits how many are kept and how fast they are uploaded", async () => {
    const u = await createUser({ onboarded: true });
    await prisma.resume.createMany({
      data: Array.from({ length: MAX_RESUMES }, (_, i) => ({ id: `r${i}`, userId: u.id, filename: "x.pdf", storageKey: `local:${i}`, sizeBytes: 1 })),
    });
    await expect(uploadResume(u.id, good())).rejects.toThrow(/up to 10/);
    const v = await createUser({ onboarded: true });
    for (let i = 0; i < 5; i++) await uploadResume(v.id, good());
    await expect(uploadResume(v.id, good())).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
