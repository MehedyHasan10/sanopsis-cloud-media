#!/usr/bin/env bash
# Rolls the CloudMedia application containers back to a previous image tag.
#
#   sudo /opt/cloudmedia/scripts/rollback.sh            # tag recorded in .last-good-tag
#   sudo /opt/cloudmedia/scripts/rollback.sh v1.3.2     # explicit tag
#
# Only the application images change. The database schema is NOT rolled back: migrations are
# expected to be backward compatible with the previous release. If a migration was destructive,
# restore the pre-deploy database backup instead (restore.sh, docs/OPERATIONS.md).
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

TAG=''
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-420}
while (($#)); do
  case $1 in
    --env-file) ENV_FILE=$2; shift 2 ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) cm_die "unknown option $1" ;;
    *) TAG=$1; shift ;;
  esac
done

cm_require_cmd docker flock
exec 9>"$DEPLOY_DIR/.deploy.lock"
flock -w 60 9 || cm_die "another deploy or rollback is running"

[[ -n $TAG ]] || TAG=$(cat "$DEPLOY_DIR/.last-good-tag" 2>/dev/null || true)
[[ $TAG =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || cm_die "no valid tag given and $DEPLOY_DIR/.last-good-tag is empty"

unset IMAGE_TAG
cm_load_env "$ENV_FILE"
export IMAGE_TAG=$TAG

APP_SERVICES=(api delivery worker-media worker-general web)
[[ ,${COMPOSE_PROFILES:-}, == *,ai,* ]] && APP_SERVICES+=(ai)

cm_log "rolling back application containers to ${TAG}"
cm_compose pull --quiet "${APP_SERVICES[@]}" || cm_warn "pull failed; using local images if present"
# RUN_MIGRATIONS=false: never run (older) migrations against a newer schema.
RUN_MIGRATIONS=false cm_compose up -d --no-build "${APP_SERVICES[@]}"

if cm_wait_healthy "$HEALTH_TIMEOUT" "${APP_SERVICES[@]}" &&
  cm_http_ok "http://127.0.0.1:${API_HOST_PORT:-4000}/api/v1/health"; then
  printf '%s\n' "$TAG" >"$DEPLOY_DIR/.last-good-tag"
  cm_set_env_var "$ENV_FILE" IMAGE_TAG "$TAG"
  cm_ok "running ${TAG}"
  cm_warn "the api container was started with RUN_MIGRATIONS=false; it keeps that until the next deploy"
  exit 0
fi
cm_compose ps >&2 || true
cm_die "rollback to ${TAG} is not healthy: check 'docker compose logs' and docs/OPERATIONS.md"
