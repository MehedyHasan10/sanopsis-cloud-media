#!/usr/bin/env bash
# Deploys an image tag of the CloudMedia application (used by .github/workflows/release.yml).
#
#   sudo /opt/cloudmedia/scripts/deploy.sh v1.4.0 [--skip-migrations] [--no-rollback]
#
# Steps: pull the new images -> make sure the datastores are up -> apply database migrations with
# the NEW image (one-off container; the running version keeps serving) -> switch the app
# containers -> wait for health -> record the tag in .last-good-tag and .env.prod.
# If the new version is unhealthy, rollback.sh restores the previous tag automatically.
# Migrations are NOT reverted by a rollback: they must stay backward compatible for one release
# (expand/contract), see docs/OPERATIONS.md.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

TAG=''
SKIP_MIGRATIONS=false
ROLLBACK=true
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-420}
while (($#)); do
  case $1 in
    --skip-migrations) SKIP_MIGRATIONS=true; shift ;;
    --no-rollback) ROLLBACK=false; shift ;;
    --env-file) ENV_FILE=$2; shift 2 ;;
    -h | --help) sed -n '2,12p' "$0"; exit 0 ;;
    -*) cm_die "unknown option $1" ;;
    *) TAG=$1; shift ;;
  esac
done
[[ $TAG =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || cm_die "usage: deploy.sh <image-tag>  (got '${TAG}')"

cm_require_cmd docker curl flock
exec 9>"$DEPLOY_DIR/.deploy.lock"
flock -n 9 || cm_die "another deploy or rollback is running"

cm_load_env "$ENV_FILE"
file_tag=$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)
PREVIOUS_TAG=$(cat "$DEPLOY_DIR/.last-good-tag" 2>/dev/null || echo "${file_tag:-}")
export IMAGE_TAG=$TAG

APP_SERVICES=(api delivery worker-media worker-general web)
[[ ,${COMPOSE_PROFILES:-}, == *,ai,* ]] && APP_SERVICES+=(ai)

cm_log "deploying ${REGISTRY:-?}/cloudmedia-*:${TAG} (previous good tag: ${PREVIOUS_TAG:-none})"

cm_log "pulling images"
cm_compose pull --quiet "${APP_SERVICES[@]}"

cm_log "ensuring datastores are running"
cm_compose up -d --no-build postgres redis seaweedfs clamav
cm_wait_healthy 300 postgres redis seaweedfs || cm_die "datastores are not healthy; nothing was changed"

if [[ $SKIP_MIGRATIONS == false ]]; then
  cm_log "applying database migrations with ${TAG}"
  if ! cm_compose run --rm --no-deps -T api migrate; then
    cm_die "migrations failed; the running version was NOT switched (still ${PREVIOUS_TAG:-unknown})"
  fi
fi

cm_log "switching application containers to ${TAG}"
cm_compose up -d --no-build --remove-orphans

healthy=true
cm_wait_healthy "$HEALTH_TIMEOUT" "${APP_SERVICES[@]}" || healthy=false
if [[ $healthy == true ]]; then
  cm_http_ok "http://127.0.0.1:${API_HOST_PORT:-4000}/api/v1/health" || { cm_warn "API health endpoint failed"; healthy=false; }
  for p in $(cm_port_range "${DELIVERY_HOST_PORT_RANGE:-4100-4101}"); do
    if cm_port_in_use "$p"; then
      cm_http_ok "http://127.0.0.1:${p}/healthz" || { cm_warn "delivery :${p} health failed"; healthy=false; }
    fi
  done
  web_status=$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' "http://127.0.0.1:${WEB_HOST_PORT:-3000}/" || true)
  [[ $web_status =~ ^[23] ]] || { cm_warn "web answered HTTP ${web_status:-none}"; healthy=false; }
fi

if [[ $healthy == true ]]; then
  printf '%s\n' "$TAG" >"$DEPLOY_DIR/.last-good-tag"
  cm_set_env_var "$ENV_FILE" IMAGE_TAG "$TAG"
  docker image prune -f >/dev/null 2>&1 || true
  cm_ok "deployed ${TAG}"
  exit 0
fi

cm_warn "deployment of ${TAG} is unhealthy"
cm_compose ps >&2 || true
for s in "${APP_SERVICES[@]}"; do
  cm_compose logs --no-color --tail 40 "$s" >&2 2>&1 || true
done
if [[ $ROLLBACK == true && -n $PREVIOUS_TAG && $PREVIOUS_TAG != "$TAG" ]]; then
  cm_warn "rolling back to ${PREVIOUS_TAG}"
  flock -u 9
  IMAGE_TAG='' "$SCRIPT_DIR/rollback.sh" --env-file "$ENV_FILE" "$PREVIOUS_TAG" ||
    cm_die "ROLLBACK FAILED: manual intervention required (docs/OPERATIONS.md, Rollback)"
  cm_die "deployment of ${TAG} failed; rolled back to ${PREVIOUS_TAG}"
fi
cm_die "deployment of ${TAG} failed (no rollback performed)"
