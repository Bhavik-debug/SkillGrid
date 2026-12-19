// How much a team needs a skill. Its own module because both server and client
// components read it: a constant imported from a "use client" file is empty on the server.

export const PRIORITY_LABELS = { 3: "Must have", 2: "Important", 1: "Nice to have" } as const;
export type Priority = keyof typeof PRIORITY_LABELS;
