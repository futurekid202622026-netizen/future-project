# syntax=docker/dockerfile:1.7
# Shared image recipe for the Node services (api, worker).
#   docker build -f infra/docker/node-service.Dockerfile --build-arg APP=api .
# Workspace packages are bundled by tsup; npm libraries come from a
# production-only install. Runs as the unprivileged `node` user.

ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG APP
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@fk/${APP}..."
RUN pnpm --filter "@fk/${APP}" run build && mkdir -p apps/${APP}/assets

FROM base AS prod-deps
ARG APP
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@fk/${APP}..."

FROM ${NODE_IMAGE} AS runtime
ARG APP
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /repo/apps/${APP}/node_modules ./apps/${APP}/node_modules
COPY --from=build --chown=node:node /repo/apps/${APP}/dist ./apps/${APP}/dist
# Static assets read at runtime (the API's Arabic PDF fonts).
COPY --from=build --chown=node:node /repo/apps/${APP}/assets ./apps/${APP}/assets
COPY --chown=node:node apps/${APP}/package.json ./apps/${APP}/package.json
WORKDIR /repo/apps/${APP}
USER node
# Entry point differs per service (server.js / main.js); set by compose `command`.
CMD ["node", "--enable-source-maps", "--import", "./dist/instrument.js", "dist/server.js"]
