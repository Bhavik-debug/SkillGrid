// OpenAPI 3.1 description of /api/v1. Hand-written next to the zod schemas
// it mirrors; tests/openapi.test.ts checks every route file is documented.

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });
const envelope = (data: unknown, meta = false) =>
  json({ type: "object", required: ["data"], properties: { data, ...(meta ? { meta: { type: "object" } } : {}) } });
const errors = (...codes: number[]) =>
  Object.fromEntries(codes.map((c) => [String(c), { description: ERROR_TEXT[c], ...json(ref("Error")) }]));
const ERROR_TEXT: Record<number, string> = {
  400: "Malformed request",
  401: "Not signed in",
  403: "Forbidden (role, ownership, or cross-site request)",
  404: "Not found",
  409: "Rule conflict (duplicate, full team, ended hackathon...)",
  422: "Validation failed",
  429: "Rate limited (see Retry-After)",
};
const idParam = (name: string, where = "path") => ({ name, in: where, required: true, schema: { type: "string" } });
const q = (name: string, schema: unknown, description?: string) => ({ name, in: "query", required: false, schema, description });
const std = errors(401, 422, 429);

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "SkillGrid API",
    version: "1.0.0",
    description:
      "Developer discovery, evidence-backed skills, hackathon teams and notifications. Authenticated with the Auth.js session cookie; state-changing requests must be same-origin. Every response is `{ data, meta? }` or `{ error: { code, message, details?, requestId } }`.",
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
              message: { type: "string" },
              details: {},
              requestId: { type: "string" },
            },
          },
        },
      },
      Recommendation: {
        type: "object",
        properties: {
          userId: { type: "string" },
          name: { type: "string" },
          score: { type: "integer", minimum: 0, maximum: 100 },
          breakdown: {
            type: "object",
            properties: { gain: { type: "number" }, evidence: { type: "number" }, availability: { type: "number" }, intent: { type: "number" } },
          },
          matched: { type: "array", items: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" }, score: { type: "integer" }, verified: { type: "boolean" }, adds: { type: "number" } } } },
          missing: { type: "array", items: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" } } } },
          reasons: { type: "array", items: { type: "string" } },
          pending: { type: "boolean" },
        },
      },
      Notification: {
        type: "object",
        properties: { id: { type: "string" }, type: { type: "string" }, title: { type: "string" }, body: { type: "string" }, link: { type: ["string", "null"] }, readAt: { type: ["string", "null"], format: "date-time" }, createdAt: { type: "string", format: "date-time" } },
      },
    },
  },
  security: [{ session: [] }],
  paths: {
    "/health": { get: { summary: "Liveness and dependency health", security: [], responses: { 200: { description: "Healthy" }, 503: { description: "Database unreachable" } } } },
    "/skills": { get: { summary: "Search the skill catalog", parameters: [q("q", { type: "string" }), q("category", { type: "string" }), q("limit", { type: "integer" })], responses: { 200: envelope({ type: "array" }, true), ...std } } },
    "/hackathons": {
      get: {
        summary: "List published hackathons (cached 60s)",
        parameters: [q("q", { type: "string" }), q("status", { enum: ["open", "upcoming", "running", "ended", "all"] }), q("source", { enum: ["devfolio", "unstop", "devpost"] }), q("cursor", { type: "string" }), q("limit", { type: "integer", maximum: 50 })],
        responses: { 200: envelope({ type: "array" }, true), ...std },
      },
    },
    "/hackathons/{slug}": { get: { summary: "A hackathon with the caller's team", parameters: [idParam("slug")], responses: { 200: envelope({ type: "object" }), ...errors(401, 403, 404) } } },
    "/developers": {
      get: {
        summary: "Discover developers",
        parameters: [q("skill", { type: "array", items: { type: "string" } }, "Up to 3; must hold all"), q("minScore", { type: "integer", minimum: 0, maximum: 100 }), q("interest", { type: "string" }), q("availability", { enum: ["WEEKDAYS", "WEEKENDS", "BOTH", "FLEXIBLE"] }), q("hackathon", { type: "string" }), q("page", { type: "integer" })],
        responses: { 200: envelope({ type: "array" }, true), ...std, ...errors(403) },
      },
    },
    "/developers/{id}": { get: { summary: "A developer's public profile", parameters: [idParam("id")], responses: { 200: envelope({ type: "object" }), ...errors(401, 403, 404) } } },
    "/me/score": { get: { summary: "Explain the caller's evidence score per skill and source, with history", responses: { 200: envelope({ type: "object" }), ...std } } },
    "/me/export": { get: { summary: "Download all of the caller's data (JSON attachment)", responses: { 200: { description: "JSON file" }, ...std } } },
    "/teams": {
      get: { summary: "The caller's teams", responses: { 200: envelope({ type: "array" }), ...std } },
      post: {
        summary: "Create a team (caller becomes lead)",
        requestBody: json({ type: "object", required: ["hackathonId", "name"], properties: { hackathonId: { type: "string" }, name: { type: "string", minLength: 2, maxLength: 60 }, description: { type: "string" }, lookingFor: { type: "array", items: { type: "string" }, maxItems: 5 }, listed: { type: "boolean" } } }),
        responses: { 201: envelope({ type: "object", properties: { teamId: { type: "string" } } }), ...std, ...errors(403, 404, 409) },
      },
    },
    "/teams/{id}/recommendations": {
      get: {
        summary: "Ranked, explained teammate candidates and a greedy plan for the open seats (members only)",
        parameters: [idParam("id"), q("skills", { type: "string" }, "Override requirements: slug or slug:weight (1-3), comma-separated"), q("limit", { type: "integer" })],
        responses: { 200: envelope({ type: "object", properties: { ranked: { type: "array", items: ref("Recommendation") }, plan: { type: "object" }, requirements: { type: "array" } } }), ...std, ...errors(403, 404) },
      },
    },
    "/teams/{id}/leave": { post: { summary: "Leave a team", parameters: [idParam("id")], responses: { 200: envelope({ type: "object" }), ...std, ...errors(404, 409) } } },
    "/teams/{id}/lead": { put: { summary: "Hand the lead role to a member (lead only)", parameters: [idParam("id")], requestBody: json({ type: "object", required: ["userId"], properties: { userId: { type: "string" } } }), responses: { 200: envelope({ type: "object" }), ...std, ...errors(403, 404, 409) } } },
    "/teams/{id}/members/{userId}": { delete: { summary: "Remove a member (lead only)", parameters: [idParam("id"), idParam("userId")], responses: { 200: envelope({ type: "object" }), ...std, ...errors(403, 404, 409) } } },
    "/teams/{id}/invites": { post: { summary: "Invite someone (lead only); expires in 7 days or at hackathon end", parameters: [idParam("id")], requestBody: json({ type: "object", required: ["userId"], properties: { userId: { type: "string" } } }), responses: { 201: envelope({ type: "object" }), ...std, ...errors(403, 404, 409) } } },
    "/teams/{id}/join-requests": { post: { summary: "Ask to join a listed team", parameters: [idParam("id")], responses: { 201: envelope({ type: "object" }), ...std, ...errors(404, 409) } } },
    "/invites": { get: { summary: "Invites to the caller, requests to their teams, and what they sent", responses: { 200: envelope({ type: "object" }), ...std } } },
    "/invites/{id}/{action}": { post: { summary: "accept | decline | cancel an invite or join request", parameters: [idParam("id"), { name: "action", in: "path", required: true, schema: { enum: ["accept", "decline", "cancel"] } }], responses: { 200: envelope({ type: "object" }), ...std, ...errors(403, 404, 409) } } },
    "/notifications": { get: { summary: "The caller's notifications, newest first", parameters: [q("unread", { enum: ["true", "false"] }), q("cursor", { type: "string" }), q("limit", { type: "integer" })], responses: { 200: envelope({ type: "array", items: ref("Notification") }, true), ...std } } },
    "/notifications/read": { post: { summary: "Mark notifications read (bulk)", requestBody: json({ oneOf: [{ type: "object", properties: { ids: { type: "array", items: { type: "string" }, maxItems: 100 } } }, { type: "object", properties: { all: { const: true } } }] }), responses: { 200: envelope({ type: "object", properties: { updated: { type: "integer" } } }), ...std } } },
    "/notifications/unread-count": { get: { summary: "Unread count", responses: { 200: envelope({ type: "object", properties: { unread: { type: "integer" } } }), ...std } } },
    "/notifications/preferences": {
      get: { summary: "Per-type notification preferences", responses: { 200: envelope({ type: "array" }), ...std } },
      put: { summary: "Update notification preferences", requestBody: json({ type: "object", properties: { preferences: { type: "array", items: { type: "object", properties: { type: { type: "string" }, inApp: { type: "boolean" }, email: { type: "boolean" } } } } } }), responses: { 200: envelope({ type: "array" }), ...std } },
    },
    "/projects/analyze": { post: { summary: "Extract required skills and roles from a project description (LLM with deterministic fallback)", requestBody: json({ type: "object", required: ["description"], properties: { description: { type: "string", minLength: 20, maxLength: 2000 } } }), responses: { 200: envelope({ type: "object" }), ...std, ...errors(403) } } },
    "/admin/audit-logs": { get: { summary: "Audit log (admins)", parameters: [q("actorId", { type: "string" }), q("entityType", { type: "string" }), q("entityId", { type: "string" }), q("action", { type: "string" }), q("cursor", { type: "string" }), q("limit", { type: "integer" })], responses: { 200: envelope({ type: "array" }, true), ...std, ...errors(403) } } },
    "/admin/jobs": { get: { summary: "Job queue stats and recent jobs by status (admins)", parameters: [q("status", { enum: ["PENDING", "RUNNING", "SUCCEEDED", "DEAD", "CANCELLED"] })], responses: { 200: envelope({ type: "object" }), ...std, ...errors(403) } } },
    "/admin/jobs/{id}/retry": { post: { summary: "Retry a dead-lettered job (admins)", parameters: [idParam("id")], responses: { 200: envelope({ type: "object" }), ...std, ...errors(403, 404, 409) } } },
  },
} as const;
