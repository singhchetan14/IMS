# syntax=docker/dockerfile:1.7
# IMS inventory core (NestJS). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t ims-api .
# Run the API:        docker run ims-api
# Run migrations:     docker run ims-api node dist/db/migrate.js
# Demo data:          docker run -e SEED_OWNER_PASSWORD=... ims-api node dist/db/seed.js

# Base images are pinned by digest (SEC-14); Dependabot proposes updates weekly.

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Install with only the manifests first so dependency layers are cached.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@ims/api..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter "@ims/api..." build
# Self-contained production folder: dist, drizzle migrations and prod node_modules only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @ims/api deploy --prod --legacy /out \
 && rm -rf /out/src /out/*.ts /out/tsconfig*.json /out/nest-cli.json

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS runtime
ENV NODE_ENV=production PORT=3000
RUN apk add --no-cache tini \
 && mkdir -p /var/lib/ims/audit-anchors \
 && chown node:node /var/lib/ims/audit-anchors
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Run as the unprivileged node user. The app writes only audit anchors, to a mounted volume
# (AUDIT_ANCHOR_DIR), so the container can run with a read-only root filesystem.
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health/live" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
