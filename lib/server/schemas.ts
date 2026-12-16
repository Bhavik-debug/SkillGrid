// Reusable zod schemas for API input.

import { z } from "zod";

export const id = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, "invalid id");
export const slug = z.string().trim().toLowerCase().min(1).max(80).regex(/^[a-z0-9][a-z0-9._+#-]*$/, "invalid slug");
export const limit = z.coerce.number().int().min(1).max(50).default(20);
export const page = z.coerce.number().int().min(1).max(10_000).default(1);
export const cursor = z.string().max(300).optional();

/** "react", "react:3" -> { slug, weight }. */
export const weightedSkill = z
  .string()
  .max(90)
  .transform((v, ctx) => {
    const [s, w] = v.split(":");
    const parsedSlug = slug.safeParse(s);
    const weight = w === undefined ? undefined : Number(w);
    if (!parsedSlug.success || (weight !== undefined && !(Number.isInteger(weight) && weight >= 1 && weight <= 3))) {
      ctx.addIssue({ code: "custom", message: `"${v}" must be slug or slug:weight (weight 1-3)` });
      return z.NEVER;
    }
    return { slug: parsedSlug.data, weight };
  });

/** A query value that may be repeated (?a=1&a=2) or comma-separated (?a=1,2). */
export function listOf<T extends z.ZodType<unknown, string>>(item: T, max: number) {
  return z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : [v]).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean)))
    .pipe(z.array(item).max(max));
}
