# syntax=docker/dockerfile:1.7
# One image build, four targets: api, worker, web, migrate (docs/runbooks/deploy.md).
FROM node:26-bookworm-slim AS base
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@12.30.1 && apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
# The web app bakes the API address and security headers in at build time.
ARG API_INTERNAL_URL=http://api:4000
ARG PAYMENT_CSP_ORIGINS
ENV API_INTERNAL_URL=$API_INTERNAL_URL PAYMENT_CSP_ORIGINS=$PAYMENT_CSP_ORIGINS NODE_ENV=production
COPY . .
RUN pnpm install --frozen-lockfile
# prisma7.config.ts requires DATABASE_URL even to generate the client; no database is contacted at build time.
# turbo.json declares the build-time variables (API_INTERNAL_URL, PAYMENT_CSP_ORIGINS) so strict env mode passes them on.
RUN export DATABASE_URL=postgresql://build-only@localhost:5432/none && pnpm gen && pnpm build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /repo /repo
RUN mkdir -p /data/files && chown node:node /data/files
USER node
ENTRYPOINT ["/usr/bin/tini", "--"]

FROM runtime AS api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]

FROM runtime AS worker
# Report card PDFs (FR-EXM-05): headless Chromium + Noto fonts for Devanagari.
USER root
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-core && rm -rf /var/lib/apt/lists/*
USER node
ENV CHROMIUM_PATH=/usr/bin/chromium
CMD ["node", "apps/worker/dist/main.js"]

FROM runtime AS web
WORKDIR /repo/apps/web
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--port", "3000"]

FROM runtime AS migrate
WORKDIR /repo/packages/db
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && pnpm exec tsx scripts/post-migrate.ts && pnpm exec tsx scripts/reference.ts"]
