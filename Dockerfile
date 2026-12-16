# One image, two roles: `npm start` (web) and `npm run worker` (job worker).
# The worker runs TypeScript through tsx, so dev dependencies stay installed.

FROM node:24-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY . .
# Placeholders: the build never connects to the database or signs sessions.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build AUTH_SECRET=build-only npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app ./
# Mount a volume here when resumes are kept on disk (RESUME_STORAGE_DIR).
RUN mkdir -p /data/resumes && chown node:node /data/resumes
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/api/v1/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
