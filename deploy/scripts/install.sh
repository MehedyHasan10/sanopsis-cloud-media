#!/usr/bin/env bash
# CloudMedia installer for Ubuntu 24.04 (idempotent; safe to re-run).
#
#   sudo deploy/scripts/install.sh [--target /opt/cloudmedia] [--data-root /srv/cloudmedia]
#                                  [--skip-port-check] [--skip-nginx-render] [--min-free-gb 20]
#
# What it does:
#   * checks prerequisites (Docker Engine, Compose v2.24+, tools, free ports, disk, memory)
#   * copies compose + configs + scripts into the target directory (never .env.prod)
#   * creates .env.prod with random secrets if it does not exist (never overwrites it)
#   * creates the data directories with the ownership each container expects
#   * renders the Nginx sites into <target>/nginx/sites/ and PRINTS the commands to enable them
#   * installs (but does not enable) the logrotate file and the systemd backup units
# What it never does: edit existing Nginx sites, reload Nginx, touch other applications or
# databases, open firewall ports, or start containers.
#
# Optional: export WEB_HOST, API_HOST, MEDIA_HOST, ADMIN_HOST, DOCS_HOST, STATUS_HOST and
# REGISTRY before the first run to pre-fill a newly created .env.prod.
set -euo pipefail

SRC_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
TARGET=/opt/cloudmedia
DATA_ROOT_ARG=''
SKIP_PORT_CHECK=false
SKIP_NGINX=false
MIN_FREE_GB=20

while (($#)); do
  case $1 in
    --target) TARGET=$2; shift 2 ;;
    --data-root) DATA_ROOT_ARG=$2; shift 2 ;;
    --skip-port-check) SKIP_PORT_CHECK=true; shift ;;
    --skip-nginx-render) SKIP_NGINX=true; shift ;;
    --min-free-gb) MIN_FREE_GB=$2; shift 2 ;;
    -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

DEPLOY_DIR=$TARGET
ENV_FILE=$TARGET/.env.prod
# shellcheck source=deploy/scripts/lib.sh
source "$SRC_DIR/scripts/lib.sh"

[[ $EUID -eq 0 ]] || cm_die "run as root (sudo $0)"

# ---- 1. prerequisites ---------------------------------------------------------------------------
cm_log "checking prerequisites"
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then
    cm_warn "tested on Ubuntu 24.04; this host is ${PRETTY_NAME:-unknown}"
  else
    cm_ok "$PRETTY_NAME"
  fi
fi

missing=()
for c in docker curl openssl envsubst ss awk sed sha256sum flock install tar; do
  command -v "$c" >/dev/null 2>&1 || missing+=("$c")
done
if ((${#missing[@]})); then
  cm_die "missing commands: ${missing[*]}  (apt install docker-ce docker-compose-plugin curl openssl gettext-base iproute2 coreutils util-linux; see docs/DEPLOYMENT.md)"
fi
docker info >/dev/null 2>&1 || cm_die "the Docker daemon is not running (systemctl status docker)"
compose_version=$(docker compose version --short 2>/dev/null || true)
[[ -n $compose_version ]] || cm_die "docker compose plugin missing (apt install docker-compose-plugin)"
compose_version=${compose_version#v}
if [[ $(printf '%s\n%s\n' 2.24.0 "$compose_version" | sort -V | head -n1) != 2.24.0 ]]; then
  cm_die "Docker Compose >= 2.24 required (found $compose_version)"
fi
cm_ok "docker $(docker version --format '{{.Server.Version}}'), compose $compose_version"

cpus=$(nproc)
mem_gb=$(free -g | awk '/^Mem:/{print $2}')
cm_ok "resources: ${cpus} vCPU, ${mem_gb} GiB RAM"
((cpus >= 4)) || cm_warn "fewer than 4 vCPUs: lower the *_CPUS limits in .env.prod"
((mem_gb >= 15)) || cm_warn "less than 16 GiB RAM: lower the *_MEM_LIMIT values in .env.prod (see compose.prod.yaml header)"

# ---- 2. files -----------------------------------------------------------------------------------
install -d -m 0755 "$TARGET"
if [[ $(cd "$SRC_DIR" && pwd -P) != $(cd "$TARGET" && pwd -P) ]]; then
  cm_log "copying deployment files $SRC_DIR -> $TARGET"
  # Product files are refreshed on every run; operator state (.env.prod, rendered sites, rclone
  # credentials, .last-good-tag) is never copied over.
  tar -C "$SRC_DIR" \
    --exclude='./.env.prod' --exclude='./.env' --exclude='./nginx/sites/*.conf' \
    --exclude='./rclone' --exclude='./.last-good-tag' --exclude='./alertmanager/alertmanager.yml' \
    -cf - . | tar -C "$TARGET" --no-same-owner -xf -
  # Alertmanager routing is operator-edited: install it once, afterwards drop a .new copy.
  if [[ -f $SRC_DIR/alertmanager/alertmanager.yml ]]; then
    if [[ ! -f $TARGET/alertmanager/alertmanager.yml ]]; then
      install -m 0644 "$SRC_DIR/alertmanager/alertmanager.yml" "$TARGET/alertmanager/alertmanager.yml"
    elif ! cmp -s "$SRC_DIR/alertmanager/alertmanager.yml" "$TARGET/alertmanager/alertmanager.yml"; then
      install -m 0644 "$SRC_DIR/alertmanager/alertmanager.yml" "$TARGET/alertmanager/alertmanager.yml.new"
      cm_warn "kept your alertmanager.yml; the shipped version is alertmanager.yml.new"
    fi
  fi
fi
find "$TARGET/scripts" -name '*.sh' -exec chmod 0755 {} +
chmod 0755 "$TARGET/seaweedfs/entrypoint.sh"
install -d -m 0700 "$TARGET/rclone"
chown -R root:root "$TARGET"

# ---- 3. .env.prod -------------------------------------------------------------------------------
docker0_ip=$(ip -4 -o addr show docker0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)
if [[ ! -f $ENV_FILE ]]; then
  cm_log "creating $ENV_FILE with fresh secrets"
  umask 077
  cp "$TARGET/.env.prod.example" "$ENV_FILE"
  gen() { openssl rand -hex "$1"; }
  cm_set_env_var "$ENV_FILE" JWT_SECRET "$(gen 48)"
  cm_set_env_var "$ENV_FILE" MASTER_KEY "$(gen 32)"
  cm_set_env_var "$ENV_FILE" POSTGRES_PASSWORD "$(gen 24)"
  cm_set_env_var "$ENV_FILE" REDIS_PASSWORD "$(gen 24)"
  cm_set_env_var "$ENV_FILE" S3_ACCESS_KEY "cm$(gen 9)"
  cm_set_env_var "$ENV_FILE" S3_SECRET_KEY "$(gen 30)"
  cm_set_env_var "$ENV_FILE" GRAFANA_ADMIN_PASSWORD "$(gen 18)"
  if [[ -n $DATA_ROOT_ARG ]]; then
    cm_set_env_var "$ENV_FILE" DATA_ROOT "$DATA_ROOT_ARG"
    cm_set_env_var "$ENV_FILE" BACKUP_ROOT "$DATA_ROOT_ARG/backups"
  fi
  [[ -n $docker0_ip ]] && cm_set_env_var "$ENV_FILE" NODE_EXPORTER_LISTEN "$docker0_ip:9100"
  for v in WEB_HOST API_HOST MEDIA_HOST ADMIN_HOST DOCS_HOST STATUS_HOST REGISTRY; do
    if [[ -n ${!v:-} ]]; then cm_set_env_var "$ENV_FILE" "$v" "${!v}"; fi
  done
  umask 022
  cm_ok "created $ENV_FILE (mode 600). Edit hostnames, SMTP, certificates and REGISTRY, then re-run."
else
  cm_ok "keeping existing $ENV_FILE (never overwritten)"
fi
chown root:root "$ENV_FILE"
chmod 0600 "$ENV_FILE"
# Plain `docker compose -f compose.prod.yaml ...` from $TARGET then picks the same variables.
[[ -e $TARGET/.env ]] || ln -s .env.prod "$TARGET/.env"

# Report variables present in the template but missing from .env.prod (after upgrades).
missing_keys=$(comm -23 \
  <(grep -oE '^[A-Z_][A-Z0-9_]*=' "$TARGET/.env.prod.example" | sort -u) \
  <(grep -oE '^[A-Z_][A-Z0-9_]*=' "$ENV_FILE" | sort -u) | tr -d '=' | tr '\n' ' ')
[[ -z $missing_keys ]] || cm_warn "variables missing from .env.prod (defaults apply; copy them from .env.prod.example if needed): $missing_keys"

cm_load_env "$ENV_FILE"
grep -qE '=change_me$' "$ENV_FILE" && cm_warn ".env.prod still contains change_me values"
needs_edit=false
for v in WEB_HOST API_HOST MEDIA_HOST; do
  [[ ${!v:-} == *example.com ]] && needs_edit=true
done
[[ ${REGISTRY:-} == *OWNER* ]] && cm_warn "set REGISTRY (e.g. ghcr.io/<your-org>) in .env.prod"
[[ $needs_edit == true ]] && cm_warn "WEB_HOST/API_HOST/MEDIA_HOST still use example.com: edit .env.prod"
if [[ -n $docker0_ip && ${NODE_EXPORTER_LISTEN%%:*} != "$docker0_ip" ]]; then
  cm_warn "NODE_EXPORTER_LISTEN=${NODE_EXPORTER_LISTEN:-} but docker0 is $docker0_ip"
fi

# ---- 4. data directories ------------------------------------------------------------------------
DATA_ROOT=${DATA_ROOT:-/srv/cloudmedia}
BACKUP_ROOT=${BACKUP_ROOT:-$DATA_ROOT/backups}
cm_log "preparing data directories under $DATA_ROOT"
mkdirown() { # mkdirown PATH UID:GID MODE  (non-recursive: never re-chowns existing data trees)
  install -d "$1"
  chown "$2" "$1"
  chmod "$3" "$1"
}
mkdirown "$DATA_ROOT" root:root 0755
mkdirown "$DATA_ROOT/postgres" 999:999 0700
mkdirown "$DATA_ROOT/redis" 999:1000 0750
mkdirown "$DATA_ROOT/seaweedfs" 1000:1000 0750
mkdirown "$DATA_ROOT/prometheus" 65534:65534 0750
mkdirown "$DATA_ROOT/grafana" 472:0 0750
mkdirown "$DATA_ROOT/ai-models" 10001:10001 0750
mkdirown "$DATA_ROOT/metrics" root:root 0755
mkdirown "$DATA_ROOT/tmp" root:root 0755
for d in api delivery worker-media worker-general; do mkdirown "$DATA_ROOT/tmp/$d" 1000:1000 0750; done
mkdirown "$BACKUP_ROOT" root:root 0750
mkdirown "$BACKUP_ROOT/scripted" root:root 0700
# In-app backups (admin panel) are written by the api/worker containers (uid 1000).
mkdirown "$DATA_ROOT/backups/app" 1000:1000 0750

avail_gb=$(df -BG --output=avail "$DATA_ROOT" | tail -n1 | tr -dc '0-9')
size_gb=$(df -BG --output=size "$DATA_ROOT" | tail -n1 | tr -dc '0-9')
cm_ok "$DATA_ROOT: ${avail_gb} GiB free of ${size_gb} GiB"
((avail_gb >= MIN_FREE_GB)) || cm_die "less than ${MIN_FREE_GB} GiB free on $DATA_ROOT (override with --min-free-gb)"
((avail_gb >= 100)) || cm_warn "less than 100 GiB free on $DATA_ROOT: lower STORAGE_*_CAP_GB in .env.prod"
alloc=$((${STORAGE_ORIGINALS_CAP_GB:-300} + ${STORAGE_DERIVED_CAP_GB:-100} + ${STORAGE_TEMP_CAP_GB:-20} + ${STORAGE_RESERVED_FREE_GB:-50}))
((alloc <= size_gb)) || cm_warn "storage allocation (${alloc} GiB) exceeds the disk size (${size_gb} GiB): adjust STORAGE_*_CAP_GB"

# ---- 5. ports -----------------------------------------------------------------------------------
stack_running=false
[[ -n $(cm_compose ps -q 2>/dev/null || true) ]] && stack_running=true
if [[ $SKIP_PORT_CHECK == false ]]; then
  cm_log "checking that the loopback ports are free"
  ports=("${API_HOST_PORT:-4000}" "${WEB_HOST_PORT:-3000}")
  read -r -a delivery_ports <<<"$(cm_port_range "${DELIVERY_HOST_PORT_RANGE:-4100-4101}")"
  ports+=("${delivery_ports[@]}")
  if [[ ,${COMPOSE_PROFILES:-}, == *,monitoring,* ]]; then
    ports+=("${GRAFANA_HOST_PORT:-3001}" "${PROMETHEUS_HOST_PORT:-9090}" "${NODE_EXPORTER_LISTEN##*:}")
  fi
  busy=()
  for p in "${ports[@]}"; do
    cm_port_in_use "$p" && busy+=("$p")
  done
  if ((${#busy[@]})); then
    if [[ $stack_running == true ]]; then
      cm_warn "ports in use (${busy[*]}): expected, the cloudmedia stack is already running"
    else
      ss -ltnp 2>/dev/null | grep -E ":($(
        IFS='|'
        echo "${busy[*]}"
      ))\b" >&2 || true
      cm_die "ports already in use: ${busy[*]}. Change the *_HOST_PORT values in .env.prod (and re-render Nginx)."
    fi
  else
    cm_ok "ports free: ${ports[*]}"
  fi
  ((${#delivery_ports[@]} >= ${DELIVERY_REPLICAS:-2})) || cm_die "DELIVERY_HOST_PORT_RANGE has fewer ports than DELIVERY_REPLICAS"
fi
listeners=$(ss -ltnp 2>/dev/null || true)
if grep -qE ':(443|80)\b.*nginx' <<<"$listeners"; then
  cm_ok "host Nginx listens on 80/443"
else
  cm_warn "no Nginx listening on 80/443 detected (the existing reverse proxy is expected to serve CloudMedia)"
fi
ufw_status=''
command -v ufw >/dev/null 2>&1 && ufw_status=$(ufw status 2>/dev/null || true)
if grep -q '^Status: active' <<<"$ufw_status"; then
  cm_warn "UFW is active: Prometheus (container) must reach node-exporter on ${NODE_EXPORTER_LISTEN:-172.17.0.1:9100}. If the 'node' target is down, allow it (review first):"
  printf '         sudo ufw allow in on docker0 from 172.16.0.0/12 to %s port %s proto tcp\n' "${NODE_EXPORTER_LISTEN%%:*}" "${NODE_EXPORTER_LISTEN##*:}" >&2
  printf '         (bridge networks of this stack: ip -br addr | grep br-)\n' >&2
fi

# ---- 6. Nginx sites (render only) ---------------------------------------------------------------
if [[ $SKIP_NGINX == false ]]; then
  if [[ $needs_edit == true ]]; then
    cm_warn "skipping Nginx rendering until the hostnames are set"
  else
    install -d -m 0755 -o root -g adm "${NGINX_LOG_DIR:-/var/log/nginx/cloudmedia}" 2>/dev/null ||
      install -d -m 0755 "${NGINX_LOG_DIR:-/var/log/nginx/cloudmedia}"
    DEPLOY_DIR=$TARGET bash "$TARGET/scripts/render-nginx.sh" --env-file "$ENV_FILE"
  fi
fi

# ---- 7. logrotate + systemd units (installed, not enabled) --------------------------------------
if [[ -d /etc/logrotate.d ]]; then
  if [[ ! -f /etc/logrotate.d/cloudmedia-nginx ]] || ! cmp -s "$TARGET/logrotate/cloudmedia-nginx" /etc/logrotate.d/cloudmedia-nginx; then
    install -m 0644 "$TARGET/logrotate/cloudmedia-nginx" /etc/logrotate.d/cloudmedia-nginx
    cm_ok "installed /etc/logrotate.d/cloudmedia-nginx"
  fi
fi
units_changed=false
for u in "$TARGET"/systemd/*.service "$TARGET"/systemd/*.timer; do
  [[ -f $u && -d /etc/systemd/system ]] || continue
  dest=/etc/systemd/system/$(basename "$u")
  if [[ ! -f $dest ]] || ! cmp -s "$u" "$dest"; then
    sed "s#/opt/cloudmedia#$TARGET#g" "$u" >"$dest.tmp" && chmod 0644 "$dest.tmp" && mv -f "$dest.tmp" "$dest"
    units_changed=true
  fi
done
if [[ $units_changed == true ]]; then
  command -v systemctl >/dev/null 2>&1 && systemctl daemon-reload
  cm_ok "installed systemd units (not enabled)"
fi

# ---- 8. next steps ------------------------------------------------------------------------------
cat >&2 <<EOF

CloudMedia files are in $TARGET, data in $DATA_ROOT. Nothing was started and no existing
service or Nginx site was modified. Next steps (docs/DEPLOYMENT.md has the details):

  1. Edit $ENV_FILE (hostnames, REGISTRY, SMTP, SSL_CERTIFICATE*, BACKUP_*), then re-run:
       sudo $TARGET/scripts/install.sh
  2. Registry login if the images are private:  sudo docker login ghcr.io
  3. Pull and start:
       cd $TARGET
       sudo docker compose --env-file .env.prod -f compose.prod.yaml pull
       sudo docker compose --env-file .env.prod -f compose.prod.yaml up -d --no-build
     (the api container applies database migrations before it starts)
  4. Create the super admin (set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env.prod first):
       sudo docker compose --env-file .env.prod -f compose.prod.yaml run --rm api seed
  5. Enable the Nginx sites printed above: review -> link -> sudo nginx -t -> reload.
  6. Backups: configure BACKUP_TARGET, then
       sudo systemctl enable --now cloudmedia-backup.timer cloudmedia-verify-backup.timer
  7. Record the running tag for rollbacks:  echo "\$IMAGE_TAG" | sudo tee $TARGET/.last-good-tag
EOF
