import { kickWorker } from "@/lib/jobs/kick";
import { MAX_RESUME_BYTES, RESUME_FILE_ERRORS } from "@/lib/resume-file";
import { listResumes, uploadResume } from "@/lib/resumes";
import { created, ok, route } from "@/lib/server/api";
import { AppError, badRequest } from "@/lib/server/errors";

// The resume page and onboarding poll this while a file is being read.
export const GET = route({ access: "user" }, async ({ user }) => ok(await listResumes(user!.id)));

export const POST = route({ access: "user" }, async ({ req, user }) => {
  // Refuse by the declared size before buffering the body. uploadResume checks the real size.
  if (Number(req.headers.get("content-length")) > MAX_RESUME_BYTES + 64 * 1024) throw new AppError("VALIDATION_FAILED", RESUME_FILE_ERRORS.tooLarge);
  const file = (await req.formData().catch(() => null))?.get("resume");
  if (!(file instanceof File)) throw badRequest('Send the PDF as multipart/form-data in a field named "resume".');
  const resume = await uploadResume(user!.id, file);
  kickWorker();
  return created({ id: resume.id, status: "PENDING" });
});
