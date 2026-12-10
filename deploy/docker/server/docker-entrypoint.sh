#!/bin/sh
# CloudMedia server image entrypoint (runs under tini as PID 1).
#
# One image runs every server process; the command picks which one:
#   node dist/main.api.js        REST API            (healthcheck: :4000/api/v1/health)
#   node dist/main.delivery.js   media origin + gRPC (healthcheck: :4100/healthz)
#   node dist/main.worker.js     BullMQ workers      (healthcheck: :4200/healthz)
# Shortcuts: api | delivery | worker | seed | migrate
#
# RUN_MIGRATIONS=true applies pending Prisma migrations before the API starts (only for the API
# process; delivery and workers never migrate). `migrate` runs them once and exits.
set -eu

SERVER_DIR=/app/apps/server

run_migrations() {
  echo "[cloudmedia-entrypoint] applying database migrations (prisma migrate deploy)"
  cd "$SERVER_DIR"
  # The Prisma CLI evaluates prisma.config.ts with jiti; the root filesystem is read-only, so
  # disable jiti's on-disk transpile cache and keep npm/XDG caches on the /tmp tmpfs.
  JITI_FS_CACHE=false npx --no prisma migrate deploy
}

case "${1:-}" in
  api) shift; set -- node dist/main.api.js "$@" ;;
  delivery) shift; set -- node dist/main.delivery.js "$@" ;;
  worker) shift; set -- node dist/main.worker.js "$@" ;;
  seed) shift; set -- node dist/scripts/seed.js "$@" ;;
  migrate)
    run_migrations
    exit 0
    ;;
esac

is_api=false
for arg in "$@"; do
  case "$arg" in
    *main.api.js) is_api=true ;;
  esac
done

if [ "$is_api" = true ] && [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  run_migrations
fi

cd "$SERVER_DIR"
exec "$@"
