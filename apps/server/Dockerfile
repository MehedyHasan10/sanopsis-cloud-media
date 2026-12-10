# syntax=docker/dockerfile:1
#
# CloudMedia server image: one image, three processes (api, delivery, worker).
# Build from the repository root (npm workspaces + root package-lock.json):
#
#   docker build -f apps/server/Dockerfile -t cloudmedia-server .
#   docker run ... cloudmedia-server node dist/main.api.js        # or main.delivery.js / main.worker.js
#
# Build order inside the image: packages/shared -> apps/server (prisma generate + tsc).
# The ignore rules for this Dockerfile live in apps/server/Dockerfile.dockerignore.

ARG NODE_IMAGE=node:22-bookworm-slim

# ---------------------------------------------------------------------------------------------
# base: Node + OpenSSL 3 (Prisma detects the engine platform from libssl)
# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Every workspace manifest is required: `npm ci` validates the whole lockfile.
FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/sdk-js/package.json packages/sdk-js/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json

# ---------------------------------------------------------------------------------------------
# deps: full dependency tree (incl. dev) for the shared + server workspaces only
# ---------------------------------------------------------------------------------------------
FROM manifests AS deps
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --workspace=@cloudmedia/shared --workspace=@cloudmedia/server --include-workspace-root=false

# ---------------------------------------------------------------------------------------------
# build: shared -> server (prisma generate + tsc)
# ---------------------------------------------------------------------------------------------
FROM deps AS build
COPY packages/shared packages/shared
COPY proto proto
COPY apps/server apps/server
# prisma.config.ts resolves env('DATABASE_URL') eagerly; `prisma generate` never connects, so a
# syntactically valid placeholder is enough at build time (nothing is baked into the image).
RUN npm run build --workspace=@cloudmedia/shared \
 && DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build --workspace=@cloudmedia/server \
 && test -f apps/server/dist/main.api.js

# ---------------------------------------------------------------------------------------------
# prod-deps: production dependencies only. The Prisma CLI (needed for `migrate deploy`) is kept:
# it is an optional peer of @prisma/client, so the lockfile marks it devOptional and
# `--omit=dev` alone does not remove it. The `test` makes the build fail loudly if that changes.
# ---------------------------------------------------------------------------------------------
FROM manifests AS prod-deps
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --workspace=@cloudmedia/shared --workspace=@cloudmedia/server --include-workspace-root=false \
 && if [ ! -x node_modules/.bin/prisma ]; then echo 'Prisma CLI missing from production dependencies' >&2; exit 1; fi \
 && mkdir -p apps/server/node_modules packages/shared/node_modules

# ---------------------------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG PG_CLIENT_MAJOR=17
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="cloudmedia-server" \
      org.opencontainers.image.description="CloudMedia api / delivery / worker processes" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

# Media toolchain + pg_dump/pg_restore matching the PostgreSQL 17 server (PGDG repository).
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    install -d /usr/share/postgresql-common/pgdg; \
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
    . /etc/os-release; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      ffmpeg \
      poppler-utils \
      ghostscript \
      fontconfig fonts-dejavu-core fonts-liberation \
      "postgresql-client-${PG_CLIENT_MAJOR}" \
      tini \
      openssl; \
    apt-get purge -y --auto-remove curl; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*; \
    ffmpeg -hide_banner -version | head -n 1; \
    ffprobe -hide_banner -version | head -n 1; \
    pdftoppm -v 2>&1 | head -n 1; \
    gs --version; \
    pg_dump --version; \
    fc-cache -f >/dev/null

ENV NODE_ENV=production \
    TZ=UTC \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_CACHE=/tmp/.npm \
    XDG_CACHE_HOME=/tmp/.cache \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    TEMP_DIR=/var/lib/cloudmedia/tmp \
    BACKUP_DIR=/var/lib/cloudmedia/backups

WORKDIR /app
# Application files are owned by root and read-only for the runtime user.
COPY --from=prod-deps /app/package.json /app/package-lock.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/server/package.json /app/apps/server/prisma.config.ts ./apps/server/
COPY --from=build /app/apps/server/prisma ./apps/server/prisma
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/proto ./proto
COPY deploy/docker/server/docker-entrypoint.sh /usr/local/bin/cloudmedia-entrypoint
COPY deploy/docker/server/healthcheck.cjs /usr/local/lib/cloudmedia/healthcheck.cjs

# Writable state lives only in mounted volumes / tmpfs (compose mounts these paths).
RUN chmod 0755 /usr/local/bin/cloudmedia-entrypoint \
 && sed -i 's/\r$//' /usr/local/bin/cloudmedia-entrypoint \
 && install -d -o node -g node -m 0750 /var/lib/cloudmedia /var/lib/cloudmedia/tmp /var/lib/cloudmedia/backups /storage-monitor

USER node
WORKDIR /app/apps/server
EXPOSE 4000 4100 4200 50051

HEALTHCHECK --interval=30s --timeout=6s --start-period=120s --start-interval=5s --retries=3 \
  CMD ["node", "/usr/local/lib/cloudmedia/healthcheck.cjs"]

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/cloudmedia-entrypoint"]
CMD ["node", "dist/main.api.js"]
