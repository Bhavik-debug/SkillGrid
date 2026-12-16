// Pure notification metadata: types, defaults and payload validation.

import { z } from "zod";

export const NOTIFICATION_TYPES = [
  "TEAM_INVITE",
  "JOIN_REQUEST",
  "INVITE_ACCEPTED",
  "INVITE_DECLINED",
  "INVITE_EXPIRED",
  "TEAM_MEMBER_JOINED",
  "TEAM_MEMBER_LEFT",
  "TEAM_MEMBER_REMOVED",
  "TEAM_LEAD_CHANGED",
  "HACKATHON_REMINDER",
  "PEER_FEEDBACK_RECEIVED",
  "SKILL_REQUEST_RESOLVED",
] as const;

export type NotificationTypeName = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_LABELS: Record<NotificationTypeName, string> = {
  TEAM_INVITE: "Team invitations",
  JOIN_REQUEST: "Join requests to my teams",
  INVITE_ACCEPTED: "Invites and requests accepted",
  INVITE_DECLINED: "Invites and requests declined",
  INVITE_EXPIRED: "Invites and requests expired",
  TEAM_MEMBER_JOINED: "Someone joins my team",
  TEAM_MEMBER_LEFT: "Someone leaves my team",
  TEAM_MEMBER_REMOVED: "I'm removed from a team",
  TEAM_LEAD_CHANGED: "Team lead changes",
  HACKATHON_REMINDER: "Hackathon starting soon",
  PEER_FEEDBACK_RECEIVED: "Peer feedback received",
  SKILL_REQUEST_RESOLVED: "Skill requests reviewed",
};

/** Defaults when the user has no preference row: in-app on, email opt-in. Invites also email by default. */
export function defaultPreference(type: NotificationTypeName): { inApp: boolean; email: boolean } {
  return { inApp: true, email: type === "TEAM_INVITE" || type === "JOIN_REQUEST" };
}

export const notificationPayloadSchema = z.object({
  userId: z.string().min(1).max(64),
  type: z.enum(NOTIFICATION_TYPES),
  title: z.string().min(1).max(140),
  body: z.string().max(1000),
  link: z
    .string()
    .max(300)
    // Only in-app paths: a notification must never become an open redirect.
    .regex(/^\/(?!\/)[\w\-./?=&%#]*$/, "link must be an app-relative path")
    .nullable()
    .optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  dedupeKey: z.string().max(200).optional(),
});

export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;
