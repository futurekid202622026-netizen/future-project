# syntax=docker/dockerfile:1.7
# One-shot image that applies the SQL migrations as app_owner, then exits.
#   docker build -f infra/docker/migrate.Dockerfile .
# Runs before the API and worker start (compose: service_completed_successfully).

ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@fk/db..."
RUN pnpm --filter @fk/db run build

FROM base AS prod-deps
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@fk/db..."

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production MIGRATIONS_DIR=/repo/packages/db/migrations
WORKDIR /repo/packages/db
COPY --from=prod-deps --chown=node:node /repo/node_modules /repo/node_modules
COPY --from=prod-deps --chown=node:node /repo/packages/db/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/packages/db/dist ./dist
COPY --chown=node:node packages/db/migrations ./migrations
COPY --chown=node:node packages/db/package.json ./package.json
ENV MIGRATIONS_DIR=/repo/packages/db/migrations
USER node
CMD ["node", "dist/cli.js", "migrate"]
