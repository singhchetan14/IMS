# syntax=docker/dockerfile:1.7
# Cloudflare test deployment image: the API build from apps/api/Dockerfile, plus a start
# script that migrates and seeds before starting. Build from the repository root:
#   docker build --platform linux/amd64 -f deploy/cloudflare/Dockerfile -t ims-api-cf .
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@ims/api..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter "@ims/api..." build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @ims/api deploy --prod --legacy /out \
 && rm -rf /out/src /out/*.ts /out/tsconfig*.json /out/nest-cli.json

FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /out ./
COPY --chown=node:node deploy/cloudflare/start.sh /app/start.sh
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# node --init-free: start.sh execs node as PID 1; Cloudflare stops it with SIGTERM.
CMD ["sh", "/app/start.sh"]
