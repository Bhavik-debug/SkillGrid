// These string values must match the Prisma enum Availability exactly
// (see prisma/schema.prisma) -- there is no separate mapping layer
// between form values and DB enum values.
//
// Per-skill comfort ratings (UserSkill rows; lib/user-skills.ts) replaced the old
// single profile-wide comfort level as of onboarding v2; the Prisma
// `comfortLevel` column is kept for backward compatibility but is no
// longer read or written anywhere in the app.

export const AVAILABILITY_OPTIONS = ["WEEKDAYS", "WEEKENDS", "BOTH", "FLEXIBLE"] as const;
export type AvailabilityOption = (typeof AVAILABILITY_OPTIONS)[number];

// Fixed list, not DB-backed (see spec's Data model changes section).
export const INTEREST_TAGS = [
  "Web Dev",
  "Backend",
  "Frontend",
  "Mobile",
  "Machine Learning",
  "Data Science",
  "DevOps",
  "Cloud",
  "Security",
  "Design (UI/UX)",
  "Game Dev",
  "Blockchain",
  "Embedded/IoT",
  "Product/Business",
] as const;
export type InterestTag = (typeof INTEREST_TAGS)[number];

export function isInterestTag(value: string): value is InterestTag {
  return (INTEREST_TAGS as readonly string[]).includes(value);
}

export const AVAILABILITY_LABELS: Record<AvailabilityOption, string> = {
  WEEKDAYS: "Weekdays",
  WEEKENDS: "Weekends",
  BOTH: "Weekdays & Weekends",
  FLEXIBLE: "Flexible",
};

// Optional preferred working hours. Values match the Prisma enum DayPart.
export const DAY_PARTS = ["MORNING", "AFTERNOON", "EVENING", "NIGHT"] as const;
export type DayPartOption = (typeof DAY_PARTS)[number];

export const DAY_PART_LABELS: Record<DayPartOption, string> = {
  MORNING: "Mornings",
  AFTERNOON: "Afternoons",
  EVENING: "Evenings",
  NIGHT: "Late nights",
};
