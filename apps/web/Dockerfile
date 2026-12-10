# syntax=docker/dockerfile:1
#
# CloudMedia web image (Next.js dashboard, admin, docs and status page).
# Build from the repository root:
#
#   docker build -f apps/web/Dockerfile -t cloudmedia-web .
#
# Requirements on apps/web/next.config.*:
#   output: 'standalone'
#   outputFileTracingRoot: <repository root>   -> standalone contains apps/web/server.js
# Nothing environment-specific is baked in: API_URL, WEB_URL, MEDIA_URL, *_HOST are read at
# runtime by the server (do not use NEXT_PUBLIC_* for them; those are inlined at build time).
# The ignore rules for this Dockerfile live in apps/web/Dockerfile.dockerignore.

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ---------------------------------------------------------------------------------------------
# deps: shared + web workspaces (all four manifests are needed to validate the lockfile)
# ---------------------------------------------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/sdk-js/package.json packages/sdk-js/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --workspace=@cloudmedia/shared --workspace=@cloudmedia/web --include-workspace-root=false

# ---------------------------------------------------------------------------------------------
# build: shared -> web (next build, standalone output)
# ---------------------------------------------------------------------------------------------
FROM deps AS build
COPY packages/shared packages/shared
COPY apps/web apps/web
ENV NODE_ENV=production
RUN npm run build --workspace=@cloudmedia/shared \
 && mkdir -p apps/web/public \
 && npm run build --workspace=@cloudmedia/web \
 && if [ ! -f apps/web/.next/standalone/apps/web/server.js ]; then \
      echo 'Expected apps/web/.next/standalone/apps/web/server.js: set output "standalone" and outputFileTracingRoot to the repository root in next.config' >&2; \
      exit 1; \
    fi

# ---------------------------------------------------------------------------------------------
# runtime: standalone server only, non-root, read-only friendly
# ---------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="cloudmedia-web" \
      org.opencontainers.image.description="CloudMedia dashboard, admin panel, developer docs and status page" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=UTC \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    KEEP_ALIVE_TIMEOUT=65000
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
# Next.js writes its image-optimisation/ISR cache here; compose mounts a tmpfs on it.
RUN install -d -o node -g node -m 0750 /app/apps/web/.next/cache
USER node
EXPOSE 3000

# Any non-5xx answer (including a redirect to the sign-in page) means the server is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --start-interval=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+(process.env.WEB_HEALTH_PATH||'/'),{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "apps/web/server.js"]
