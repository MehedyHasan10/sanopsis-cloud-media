#!/usr/bin/env bash
# Shared helpers for the CloudMedia deploy scripts. Source it; do not execute it.
#   DEPLOY_DIR  directory holding compose.prod.yaml (repo: deploy/, server: /opt/cloudmedia)
#   ENV_FILE    the .env.prod file (default: $DEPLOY_DIR/.env.prod)

# shellcheck disable=SC2034  # variables are used by the scripts that source this file
CM_LIB_LOADED=1
DEPLOY_DIR=${DEPLOY_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
ENV_FILE=${ENV_FILE:-$DEPLOY_DIR/.env.prod}
COMPOSE_FILE_PATH=${COMPOSE_FILE_PATH:-$DEPLOY_DIR/compose.prod.yaml}

if [[ -t 2 ]]; then
  _CM_RED=$'\033[31m' _CM_YEL=$'\033[33m' _CM_GRN=$'\033[32m' _CM_DIM=$'\033[2m' _CM_RST=$'\033[0m'
else
  _CM_RED='' _CM_YEL='' _CM_GRN='' _CM_DIM='' _CM_RST=''
fi

cm_log() { printf '%s[%s]%s %s\n' "$_CM_DIM" "$(date -u +%H:%M:%S)" "$_CM_RST" "$*" >&2; }
cm_ok() { printf '%s[ ok ]%s %s\n' "$_CM_GRN" "$_CM_RST" "$*" >&2; }
cm_warn() { printf '%s[warn]%s %s\n' "$_CM_YEL" "$_CM_RST" "$*" >&2; }
cm_die() {
  printf '%s[fail]%s %s\n' "$_CM_RED" "$_CM_RST" "$*" >&2
  exit 1
}

cm_require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || cm_die "required command not found: $c"
  done
}

# Expands ${NAME} references using variables that are already set (no command execution).
_cm_expand() {
  local s=$1 out='' name
  while [[ $s =~ ^([^$]*)\$\{([A-Za-z_][A-Za-z0-9_]*)\}(.*)$ ]]; do
    out+="${BASH_REMATCH[1]}"
    name=${BASH_REMATCH[2]}
    out+="${!name-}"
    s=${BASH_REMATCH[3]}
  done
  printf '%s' "$out$s"
}

# Loads KEY=VALUE lines without executing the file (safe for values with spaces, <, >, $).
# Like Docker Compose, variables already present in the environment win over the file, and a
# key repeated in the file takes its last value.
cm_load_env() {
  local file=${1:-$ENV_FILE} line key value
  local -A preset=()
  [[ -f $file ]] || cm_die "env file not found: $file"
  while IFS= read -r key; do preset[$key]=1; done < <(compgen -e)
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*# || ! $line =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] && continue
    key=${BASH_REMATCH[1]}
    value=${BASH_REMATCH[2]}
    if [[ $value =~ ^\'(.*)\'[[:space:]]*$ ]]; then
      value=${BASH_REMATCH[1]}
    elif [[ $value =~ ^\"(.*)\"[[:space:]]*$ ]]; then
      value=$(_cm_expand "${BASH_REMATCH[1]}")
    else
      value=${value%%[[:space:]]#*}
      value=${value%"${value##*[![:space:]]}"}
      value=$(_cm_expand "$value")
    fi
    if [[ -z ${preset[$key]+x} ]]; then
      export "$key=$value"
    fi
  done <"$file"
}

# Replaces KEY=... in an env file (or appends it), keeping ownership and permissions.
cm_set_env_var() {
  local file=$1 key=$2 value=$3 tmp
  tmp=$(mktemp "${file}.XXXXXX")
  if grep -qE "^${key}=" "$file"; then
    awk -v k="$key" -v v="$value" 'BEGIN { FS = OFS = "=" } $1 == k { print k "=" v; next } { print }' "$file" >"$tmp"
  else
    cat "$file" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  chmod --reference="$file" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  chown --reference="$file" "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$file"
}

cm_compose() {
  docker compose \
    --project-name "${COMPOSE_PROJECT_NAME:-cloudmedia}" \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE_PATH" \
    "$@"
}

# True when something listens on TCP port $1 (any address).
cm_port_in_use() {
  local port=$1
  if command -v ss >/dev/null 2>&1; then
    [[ -n $(ss -Hltn "sport = :$port" 2>/dev/null) ]]
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null
  fi
}

# Expands "4100-4101" into "4100 4101".
cm_port_range() {
  local range=$1 from to
  if [[ $range =~ ^([0-9]+)-([0-9]+)$ ]]; then
    from=${BASH_REMATCH[1]} to=${BASH_REMATCH[2]}
    seq "$from" "$to" | tr '\n' ' '
  else
    printf '%s' "$range"
  fi
}

# Waits until every container of the given services reports "healthy" (or "running" when the
# service has no healthcheck). Usage: cm_wait_healthy <timeout-seconds> svc...
cm_wait_healthy() {
  local timeout=$1
  shift
  local deadline=$((SECONDS + timeout)) svc ids id state pending
  while :; do
    pending=''
    for svc in "$@"; do
      ids=$(cm_compose ps -q "$svc" 2>/dev/null || true)
      if [[ -z $ids ]]; then
        pending+=" $svc(absent)"
        continue
      fi
      for id in $ids; do
        state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing)
        case $state in
          healthy | running) ;;
          *) pending+=" $svc($state)" ;;
        esac
      done
    done
    [[ -z $pending ]] && return 0
    if ((SECONDS >= deadline)); then
      cm_warn "not healthy after ${timeout}s:$pending"
      return 1
    fi
    sleep 5
  done
}

# ---- backups -------------------------------------------------------------------------------------

# rclone path prefix of the configured off-host backup destination (empty for BACKUP_TARGET=none).
cm_backup_dest() {
  local prefix=${BACKUP_REMOTE_PREFIX:-cloudmedia}
  case ${BACKUP_TARGET:-none} in
    none) printf '' ;;
    local) printf '/target/%s' "$prefix" ;;
    s3)
      [[ -n ${BACKUP_S3_BUCKET:-} && -n ${BACKUP_S3_ENDPOINT:-} ]] || cm_die "BACKUP_TARGET=s3 needs BACKUP_S3_ENDPOINT and BACKUP_S3_BUCKET"
      printf 'dst:%s/%s' "$BACKUP_S3_BUCKET" "$prefix"
      ;;
    sftp)
      [[ -n ${BACKUP_SFTP_HOST:-} && -n ${BACKUP_SFTP_USER:-} ]] || cm_die "BACKUP_TARGET=sftp needs BACKUP_SFTP_HOST and BACKUP_SFTP_USER"
      [[ -f $DEPLOY_DIR/rclone/sftp_key ]] || cm_die "missing $DEPLOY_DIR/rclone/sftp_key (private key for the SFTP backup user)"
      printf 'sftp:%s/%s' "${BACKUP_SFTP_PATH:-cloudmedia-backups}" "$prefix"
      ;;
    rclone)
      [[ -n ${BACKUP_RCLONE_REMOTE:-} ]] || cm_die "BACKUP_TARGET=rclone needs BACKUP_RCLONE_REMOTE (a remote from $DEPLOY_DIR/rclone/rclone.conf)"
      printf '%s/%s' "$BACKUP_RCLONE_REMOTE" "$prefix"
      ;;
    *) cm_die "BACKUP_TARGET must be none, local, s3, sftp or rclone" ;;
  esac
}

# Runs rclone in a throwaway container on the stack networks. Remote "cm:" is the SeaweedFS bucket
# store, /backups is BACKUP_ROOT, /target is BACKUP_LOCAL_TARGET_DIR (BACKUP_TARGET=local).
cm_rclone() {
  local extra=()
  if [[ ${BACKUP_TARGET:-none} == local ]]; then
    [[ -d ${BACKUP_LOCAL_TARGET_DIR:-} ]] || cm_die "BACKUP_LOCAL_TARGET_DIR (${BACKUP_LOCAL_TARGET_DIR:-unset}) does not exist"
    extra+=(-v "${BACKUP_LOCAL_TARGET_DIR}:/target")
  fi
  cm_compose --profile tools run --rm --no-deps -T "${extra[@]}" rclone "$@"
}

# Writes Prometheus textfile metrics for node-exporter: cm_write_metric NAME VALUE [HELP]
cm_write_metric() {
  local dir=${DATA_ROOT:-/srv/cloudmedia}/metrics file name=$1 value=$2 help=${3:-$1}
  [[ -d $dir ]] || return 0
  file=$dir/${name}.prom
  printf '# HELP %s %s\n# TYPE %s gauge\n%s %s\n' "$name" "$help" "$name" "$name" "$value" >"$file.tmp"
  chmod 0644 "$file.tmp"
  mv -f "$file.tmp" "$file"
}

# HTTP probe with curl (status 2xx/3xx). Usage: cm_http_ok URL [extra curl args...]
cm_http_ok() {
  local url=$1
  shift
  curl -fsS -o /dev/null --max-time 10 "$@" "$url"
}
