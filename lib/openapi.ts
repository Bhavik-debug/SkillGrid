// OpenAPI 3.1 description of /api/v1. Parameters and bodies are generated from
// the zod schemas the handlers parse with; only summaries and response shapes
// are written by hand. `npm run openapi` writes docs/openapi.json, and
// tests/openapi.test.ts checks that file and the list of routes.

import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

import * as api from "@/lib/schemas/api";
import * as domain from "@/lib/schemas/domain";

type Json = Record<string, unknown>;

function schemaOf(schema: z.ZodTypeAny): Json {
  // "input": what a client sends, before trimming and other transforms.
  const { $schema: _omitted, ...rest } = zodToJsonSchema(schema, {
    target: "jsonSchema2019-09",
    $refStrategy: "none",
    pipeStrategy: "input",
    effectStrategy: "input",
  }) as Json;
  void _omitted;
  return rest;
}

function queryParameters(schema: z.ZodTypeAny): Json[] {
  const { properties = {}, required = [] } = schemaOf(schema) as { properties?: Record<string, Json>; required?: string[] };
  return Object.entries(properties).map(([name, s]) => {
    const { description, ...rest } = s;
    return { name, in: "query", required: required.includes(name), ...(description ? { description } : {}), schema: rest };
  });
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });

const ERROR_TEXT: Record<number, string> = {
  400: "Malformed request",
  401: "Not signed in",
  403: "Forbidden (role, ownership, or cross-site request)",
  404: "Not found",
  409: "Rule conflict (duplicate, full team, ended hackathon...)",
  422: "Validation failed",
  429: "Rate limited (see Retry-After)",
  503: "A required integration is not configured",
};

type Op = {
  summary: string;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
  /** Non-JSON request body. */
  requestBody?: Json;
  status?: 200 | 201;
  data?: Json;
  /** Responses carry `meta` (cursors, counts). */
  meta?: boolean;
  errors?: number[];
};

const OBJECT = { type: "object" };
const LIST = { type: "array", items: OBJECT };

function operation(path: string, op: Op): Json {
  const names = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  const parameters = [
    ...names.map((name) => ({
      name,
      in: "path",
      required: true,
      schema: name === "action" ? schemaOf(api.inviteAction) : { type: "string" },
    })),
    ...(op.query ? queryParameters(op.query) : []),
  ];
  const codes = [...new Set([401, 422, 429, ...(op.body ? [400] : []), ...(names.length > 0 ? [404] : []), ...(op.errors ?? [])])].sort();
  return {
    summary: op.summary,
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(op.body ? { requestBody: { required: true, ...json(schemaOf(op.body)) } } : op.requestBody ? { requestBody: op.requestBody } : {}),
    responses: {
      [String(op.status ?? 200)]: {
        description: op.status === 201 ? "Created" : "OK",
        ...json({ type: "object", required: ["data"], properties: { data: op.data ?? OBJECT, ...(op.meta ? { meta: OBJECT } : {}) } }),
      },
      ...Object.fromEntries(codes.map((c) => [String(c), { description: ERROR_TEXT[c], ...json(ref("Error")) }])),
    },
  };
}

const open = (summary: string, responses: Json) => ({ summary, security: [], responses });

const OPERATIONS: Record<string, Record<string, Op>> = {
  "/skills": { get: { summary: "Search the skill catalog. meta.total counts the matches", query: api.skillsQuery, data: LIST, meta: true } },
  "/hackathons": { get: { summary: "List published hackathons (cached 60s)", query: api.hackathonsQuery, data: LIST, meta: true } },
  "/hackathons/{slug}": { get: { summary: "A hackathon with the caller's team", errors: [403] } },
  "/developers": { get: { summary: "Discover developers, ranked and keyset-paginated", query: api.developersQuery, data: LIST, meta: true, errors: [400, 403] } },
  "/developers/{id}": { get: { summary: "A developer's public profile: skills with verification and evidence counts, never email or files", errors: [403] } },

  "/me": { delete: { summary: "Delete the caller's account and personal data for good", body: domain.deleteAccountInput, errors: [409] } },
  "/me/profile": {
    get: { summary: "The caller's editable profile", errors: [403, 404] },
    patch: { summary: "Change some profile fields. Missing keys stay as they are, null clears", body: domain.profilePatch, errors: [403, 404] },
  },
  "/me/skills": { get: { summary: "The caller's self-rated skills", data: LIST } },
  "/me/skills/{slug}": {
    get: { summary: "One of the caller's skills" },
    put: { summary: "Add a skill or change its rating", body: domain.skillRatingInput },
    delete: { summary: "Remove a skill" },
  },
  "/me/skill-requests": {
    get: { summary: "The caller's requests for missing skills: pending, or rejected with a reason", data: LIST },
    post: { summary: "Ask for a missing skill (201), or add it when the catalog already has it (200)", body: domain.skillRequestInput, status: 201, errors: [409] },
  },
  "/me/score": { get: { summary: "The caller's score per skill and source, with the evidence behind it and history" } },
  "/me/feedback": { get: { summary: "Ratings and comments about the caller, averaged and unsigned" } },
  "/me/resumes": {
    get: { summary: "The caller's resumes and how reading each one went", data: LIST },
    post: {
      summary: "Upload a PDF resume. It is read in the background; poll the GET for its status",
      requestBody: {
        required: true,
        content: { "multipart/form-data": { schema: { type: "object", required: ["resume"], properties: { resume: { type: "string", format: "binary" } } } } },
      },
      status: 201,
      errors: [400, 503],
    },
  },
  "/me/resumes/{id}": { get: { summary: "One resume" }, delete: { summary: "Delete a resume, its file and its evidence" } },
  "/me/github": {
    get: { summary: "The connected GitHub account and its last sync, or null" },
    post: { summary: "Sync GitHub evidence now", errors: [404, 409] },
    delete: { summary: "Disconnect GitHub and remove its evidence", errors: [404] },
  },

  "/teams": {
    get: { summary: "The caller's teams", data: LIST, errors: [403] },
    post: {
      summary: "Create a team (the caller becomes lead). Needs that can't be used come back in `rejected`",
      body: api.createTeamBody,
      status: 201,
      data: { type: "object", properties: { teamId: { type: "string" }, rejected: LIST } },
      errors: [403, 404, 409],
    },
  },
  "/teams/{id}/recommendations": {
    get: {
      summary: "Ranked, explained candidates, a greedy plan for the open seats and, for up to 3 seats, the best possible coverage (members only)",
      query: api.recommendationsQuery,
      data: {
        type: "object",
        properties: {
          ranked: { type: "array", items: ref("Recommendation") },
          plan: OBJECT,
          optimal: { type: ["object", "null"] },
          matrix: LIST,
          requirements: LIST,
          target: { type: "integer" },
        },
      },
      errors: [403],
    },
  },
  "/teams/{id}/leave": { post: { summary: "Leave a team", errors: [403, 409] } },
  "/teams/{id}/lead": { put: { summary: "Hand the lead role to a member (lead only)", body: api.userIdBody, errors: [403, 409] } },
  "/teams/{id}/members/{userId}": { delete: { summary: "Remove a member (lead only)", errors: [403, 409] } },
  "/teams/{id}/invites": { post: { summary: "Invite someone (lead only); expires in 7 days or at hackathon end", body: api.userIdBody, status: 201, errors: [403, 409] } },
  "/teams/{id}/join-requests": { post: { summary: "Ask to join a listed team", status: 201, errors: [403, 409] } },
  "/invites": { get: { summary: "Invites to the caller, requests to their teams, and what they sent", errors: [403] } },
  "/invites/{id}/{action}": { post: { summary: "Accept, decline or cancel an invite or join request", errors: [403, 409] } },

  "/feedback": { post: { summary: "Rate a teammate from an ended hackathon; sending it again replaces the ratings", body: domain.feedbackRequest, status: 201, errors: [403, 404, 409] } },
  "/feedback/pending": { get: { summary: "Ended hackathons whose teammates the caller can still rate", data: LIST, errors: [403] } },

  "/notifications": { get: { summary: "The caller's notifications, newest first", query: api.notificationsQuery, data: { type: "array", items: ref("Notification") }, meta: true } },
  "/notifications/read": { post: { summary: "Mark notifications read (bulk)", body: api.markReadBody } },
  "/notifications/unread-count": { get: { summary: "Unread count" } },
  "/notifications/preferences": {
    get: { summary: "Per-type notification preferences", data: LIST },
    put: { summary: "Update notification preferences", body: api.preferencesBody, data: LIST },
  },
  "/projects/analyze": { post: { summary: "Skills and roles a project description needs (LLM with a keyword fallback)", body: api.analyzeBody, errors: [403] } },

  "/admin/audit-logs": { get: { summary: "Audit log", query: api.auditLogsQuery, data: LIST, meta: true, errors: [403] } },
  "/admin/jobs": { get: { summary: "Job queue stats and recent jobs by status", query: api.jobsQuery, errors: [403] } },
  "/admin/jobs/{id}/retry": { post: { summary: "Retry a dead-lettered job", errors: [403, 409] } },
  "/admin/skill-requests": { get: { summary: "Pending skill requests, grouped", data: LIST, errors: [403] } },
  "/admin/skill-requests/{key}": { post: { summary: "Approve, merge or reject a group of skill requests", body: domain.skillRequestDecision, errors: [403, 409] } },
  "/admin/hackathons": {
    get: { summary: "Hackathons of every visibility", data: LIST, errors: [403] },
    post: { summary: "Create a hackathon", body: domain.hackathonInput, status: 201, errors: [403, 409] },
  },
  "/admin/hackathons/{id}": {
    put: { summary: "Replace a hackathon's details", body: domain.hackathonInput, errors: [403, 409] },
    patch: { summary: "Publish or hide a hackathon", body: domain.hackathonVisibility, errors: [403] },
  },
  "/admin/users": { get: { summary: "Find users", query: api.usersQuery, data: LIST, meta: true, errors: [403] } },
  "/admin/users/{id}": { patch: { summary: "Change a role, suspend or reinstate a user", body: domain.userAdminPatch, errors: [403, 409] } },
};

const str = { type: "string" };
const nullableDate = { type: ["string", "null"], format: "date-time" };

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "SkillGrid API",
    version: "1.1.0",
    description:
      "Developer discovery, evidence-backed skills, hackathon teams, peer feedback and notifications. Authenticated with the Auth.js session cookie; state-changing requests must be same-origin. Every response is `{ data, meta? }` or `{ error: { code, message, details?, requestId } }`.",
  },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { session: { type: "apiKey", in: "cookie", name: "authjs.session-token" } },
    schemas: {
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            required: ["code", "message", "requestId"],
            properties: {
              code: { type: "string", enum: ["BAD_REQUEST", "VALIDATION_FAILED", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "RATE_LIMITED", "UNAVAILABLE", "INTERNAL"] },
              message: str,
              details: {},
              requestId: str,
            },
          },
        },
      },
      Recommendation: {
        type: "object",
        properties: {
          userId: str,
          name: str,
          score: { type: "integer", minimum: 0, maximum: 100 },
          breakdown: {
            type: "object",
            properties: { gain: { type: "number" }, evidence: { type: "number" }, availability: { type: "number" }, intent: { type: "number" } },
          },
          matched: {
            type: "array",
            items: {
              type: "object",
              properties: { slug: str, name: str, score: { type: "integer" }, verified: { type: "boolean" }, selfOnly: { type: "boolean" }, adds: { type: "number" } },
            },
          },
          missing: { type: "array", items: { type: "object", properties: { slug: str, name: str } } },
          reasons: { type: "array", items: str },
          pending: { type: "boolean" },
          whyNot: { type: ["string", "null"] },
        },
      },
      Notification: {
        type: "object",
        properties: { id: str, type: str, title: str, body: str, link: { type: ["string", "null"] }, readAt: nullableDate, createdAt: { type: "string", format: "date-time" } },
      },
    },
  },
  security: [{ session: [] }],
  paths: {
    "/health": { get: open("Liveness, with database, cache and queue state", { 200: { description: "The process is up" } }) },
    "/ready": { get: open("Readiness: can this instance serve requests, and which integrations are on", { 200: { description: "Ready or degraded" }, 503: { description: "Not ready" } }) },
    "/me/export": { get: { summary: "Download all of the caller's data", responses: { 200: { description: "JSON file" }, 401: { description: ERROR_TEXT[401], ...json(ref("Error")) } } } },
    ...Object.fromEntries(
      Object.entries(OPERATIONS).map(([path, ops]) => [path, Object.fromEntries(Object.entries(ops).map(([method, op]) => [method, operation(path, op)]))]),
    ),
  } as Record<string, Json>,
};
