"use client";

import { useRef, useState, useTransition } from "react";

import { uploadResumeAction } from "@/app/(protected)/profile/resume/actions";
import { RESUME_FILE_ERRORS, resumeFileError } from "@/lib/resume-file";

/**
 * One file field, one problem. Choosing another file clears whatever was wrong
 * with the last one, so a stale server message never sits beside a new one.
 */
export function useResumeUpload(onUploaded: (id: string) => void) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function pick(next: File | null | undefined) {
    setFile(next ?? null);
    setProblem(next ? resumeFileError(next) : null);
  }

  function reset() {
    pick(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function submit() {
    if (pending) return;
    if (!file) {
      setProblem(RESUME_FILE_ERRORS.missing);
      return;
    }
    if (problem && resumeFileError(file)) return;
    const data = new FormData();
    data.set("resume", file);
    setProblem(null);
    startTransition(async () => {
      try {
        const result = await uploadResumeAction(data);
        if (!result.ok) {
          setProblem(result.error);
          return;
        }
        reset();
        onUploaded(result.id);
      } catch {
        setProblem("The upload was interrupted. Check your connection and try again.");
      }
    });
  }

  return { inputRef, file, problem, pending, pick, submit };
}
