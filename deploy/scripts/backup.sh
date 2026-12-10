#!/usr/bin/env bash
# CloudMedia backup: PostgreSQL dump + object storage mirror, copied off-host.
#
#   sudo /opt/cloudmedia/scripts/backup.sh [--no-assets] [--no-upload] [--dry-run]
#
# Produces $BACKUP_ROOT/scripted/<UTC timestamp>/ with
#   cloudmedia.dump[.age|.gpg]   pg_dump custom format (-Fc) of the "cloudmedia" database
#   globals.sql[.age|.gpg]       roles (pg_dumpall --globals-only --no-role-passwords)
#   manifest.json                image tag, migration count, exact row counts per table
#   SHA256SUMS                   checksums of every file above
# then (BACKUP_TARGET != none) copies that directory to <dest>/db/<timestamp>/ and mirrors the
# S3 bucket to <dest>/assets/current/ with rclone (changed/deleted objects are kept under
# <dest>/assets/archive/<timestamp>/ for BACKUP_ASSET_ARCHIVE_DAYS). Retention:
# BACKUP_RETENTION_DAYS locally and remotely. Encryption: BACKUP_AGE_RECIPIENT (age) or
# BACKUP_GPG_RECIPIENT (gpg) encrypt the database files; use an rclone "crypt" remote
# (BACKUP_TARGET=rclone) to encrypt the asset mirror as well.
# Runs from cloudmedia-backup.timer; alternatively use the in-app backup scheduler.
set -Eeuo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

DO_ASSETS=true
DO_UPLOAD=true
DRY_RUN=false
while (($#)); do
  case $1 in
    --no-assets) DO_ASSETS=false; shift ;;
    --no-upload) DO_UPLOAD=false; shift ;;
    --dry-run) DRY_RUN=true; shift ;;
    --env-file) ENV_FILE=$2; shift 2 ;;
    -h | --help) sed -n '2,19p' "$0"; exit 0 ;;
    *) cm_die "unknown argument: $1" ;;
  esac
done

cm_require_cmd docker sha256sum flock
cm_load_env "$ENV_FILE"
umask 077

BACKUP_ROOT=${BACKUP_ROOT:-${DATA_ROOT:-/srv/cloudmedia}/backups}
RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-14}
ARCHIVE_DAYS=${BACKUP_ASSET_ARCHIVE_DAYS:-30}
[[ ${BACKUP_ASSETS:-true} == true ]] || DO_ASSETS=false
DEST=$(cm_backup_dest)
TS=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$BACKUP_ROOT/scripted/$TS
STARTED=$SECONDS

run() {
  if [[ $DRY_RUN == true ]]; then
    printf '[dry-run] %s\n' "$*" >&2
  else
    "$@"
  fi
}

install -d -m 0700 "$BACKUP_ROOT/scripted"
exec 8>"$BACKUP_ROOT/.backup.lock"
flock -n 8 || cm_die "another backup is running"

on_error() {
  local rc=$?
  cm_warn "backup failed (exit $rc); partial files left in $WORK"
  [[ $DRY_RUN == true ]] || cm_write_metric cloudmedia_backup_last_failure_timestamp_seconds "$(date +%s)" "Unix time of the last failed scripted backup"
  exit "$rc"
}
trap on_error ERR

[[ -n $(cm_compose ps --status running -q postgres 2>/dev/null) ]] || cm_die "the postgres container is not running"

cm_log "backup $TS -> $WORK (target: ${BACKUP_TARGET:-none})"
run install -d -m 0700 "$WORK"

# ---- 1. database --------------------------------------------------------------------------------
cm_log "dumping database"
if [[ $DRY_RUN == false ]]; then
  cm_compose exec -T postgres pg_dump -U cloudmedia -d cloudmedia -Fc -Z 6 >"$WORK/cloudmedia.dump"
  cm_compose exec -T postgres pg_dumpall -U cloudmedia --globals-only --no-role-passwords >"$WORK/globals.sql"
  # The archive must be readable by pg_restore (catches truncated dumps).
  cm_compose exec -T postgres pg_restore --list <"$WORK/cloudmedia.dump" >/dev/null
  dump_bytes=$(stat -c %s "$WORK/cloudmedia.dump")
  ((dump_bytes > 0)) || cm_die "empty database dump"

  counts=$(cm_compose exec -T postgres psql -U cloudmedia -d cloudmedia -At -F '|' -c "
    SELECT table_name,
           (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name;")
  migrations=$(cm_compose exec -T postgres psql -U cloudmedia -d cloudmedia -At -c \
    "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;" 2>/dev/null || echo 0)
  pg_version=$(cm_compose exec -T postgres psql -U cloudmedia -d cloudmedia -At -c 'SHOW server_version;')
  {
    printf '{\n'
    printf '  "format": 1,\n'
    printf '  "createdAt": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '  "host": "%s",\n' "$(hostname -f 2>/dev/null || hostname)"
    printf '  "imageTag": "%s",\n' "${IMAGE_TAG:-unknown}"
    printf '  "postgresVersion": "%s",\n' "${pg_version//[$'\r\n']/}"
    printf '  "migrationsApplied": %s,\n' "${migrations//[^0-9]/}"
    printf '  "dumpBytes": %s,\n' "$dump_bytes"
    printf '  "s3Bucket": "%s",\n' "${S3_BUCKET:-cloudmedia}"
    printf '  "tables": {'
    sep=''
    while IFS='|' read -r t c; do
      [[ -n $t ]] || continue
      c=${c//[^0-9]/}
      printf '%s\n    "%s": %s' "$sep" "$t" "${c:-0}"
      sep=','
    done <<<"${counts//$'\r'/}"
    printf '\n  }\n}\n'
  } >"$WORK/manifest.json"
else
  run pg_dump -Fc "->" "$WORK/cloudmedia.dump"
fi

# ---- 2. optional encryption ---------------------------------------------------------------------
encrypt() {
  local f=$1
  if [[ -n ${BACKUP_AGE_RECIPIENT:-} ]]; then
    cm_require_cmd age
    run age -r "$BACKUP_AGE_RECIPIENT" -o "$f.age" "$f"
    run rm -f "$f"
  elif [[ -n ${BACKUP_GPG_RECIPIENT:-} ]]; then
    cm_require_cmd gpg
    run gpg --batch --yes --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" --output "$f.gpg" --encrypt "$f"
    run rm -f "$f"
  fi
}
if [[ -n ${BACKUP_AGE_RECIPIENT:-}${BACKUP_GPG_RECIPIENT:-} ]]; then
  cm_log "encrypting database files"
  encrypt "$WORK/cloudmedia.dump"
  encrypt "$WORK/globals.sql"
else
  cm_warn "database dump is NOT encrypted (set BACKUP_AGE_RECIPIENT or BACKUP_GPG_RECIPIENT)"
fi

# ---- 3. checksums -------------------------------------------------------------------------------
if [[ $DRY_RUN == false ]]; then
  mapfile -t files < <(find "$WORK" -maxdepth 1 -type f ! -name 'SHA256SUMS*' -printf '%f\n' | sort)
  (cd "$WORK" && sha256sum "${files[@]}" >SHA256SUMS.tmp && mv -f SHA256SUMS.tmp SHA256SUMS)
  chmod 0600 "$WORK"/*
  cm_ok "database backup: $(du -sh "$WORK" | cut -f1)"
fi

# ---- 4. off-host copies -------------------------------------------------------------------------
if [[ -z $DEST ]]; then
  cm_warn "BACKUP_TARGET=none: the backup stays on this server only (not a disaster-recovery copy)"
elif [[ $DO_UPLOAD == true ]]; then
  cm_log "copying database backup to $DEST/db/$TS"
  run cm_rclone copy "/backups/scripted/$TS" "$DEST/db/$TS" --stats-one-line --stats 60s -v

  if [[ $DO_ASSETS == true ]]; then
    cm_log "mirroring bucket ${S3_BUCKET:-cloudmedia} to $DEST/assets/current"
    run cm_rclone sync "cm:${S3_BUCKET:-cloudmedia}" "$DEST/assets/current" \
      --backup-dir "$DEST/assets/archive/$TS" \
      --fast-list --transfers 8 --checkers 16 --stats-one-line --stats 60s -v
  fi

  cm_log "pruning remote copies older than ${RETENTION_DAYS}d (db) / ${ARCHIVE_DAYS}d (asset archive)"
  # Prune by the timestamped directory names, not file modification times: archived objects keep
  # their original upload time, so --min-age would delete them too early.
  prune_remote() { # prune_remote BASE DAYS
    local base=$1 days=$2 cutoff listing d
    cutoff=$(date -u -d "-${days} days" +%Y%m%dT%H%M%SZ)
    listing=$(cm_rclone lsf --dirs-only "$base" 2>/dev/null || true)
    while IFS= read -r d; do
      d=${d%/}
      d=${d%$'\r'}
      [[ $d =~ ^20[0-9]{6}T[0-9]{6}Z$ && $d < $cutoff ]] || continue
      run cm_rclone purge "$base/$d" -q || cm_warn "could not prune $base/$d"
    done <<<"$listing"
  }
  prune_remote "$DEST/db" "$RETENTION_DAYS"
  if [[ $DO_ASSETS == true ]]; then
    prune_remote "$DEST/assets/archive" "$ARCHIVE_DAYS"
  fi
fi

# ---- 5. local retention -------------------------------------------------------------------------
cm_log "pruning local backups older than ${RETENTION_DAYS} days"
if [[ $DRY_RUN == false ]]; then
  find "$BACKUP_ROOT/scripted" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$RETENTION_DAYS" -print -exec rm -rf {} + >&2
else
  find "$BACKUP_ROOT/scripted" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$RETENTION_DAYS" -printf '[dry-run] rm -rf %p\n' >&2
fi

if [[ $DRY_RUN == false ]]; then
  cm_write_metric cloudmedia_backup_last_success_timestamp_seconds "$(date +%s)" "Unix time of the last successful scripted backup"
  cm_write_metric cloudmedia_backup_last_duration_seconds "$((SECONDS - STARTED))" "Duration of the last successful scripted backup"
  cm_write_metric cloudmedia_backup_last_size_bytes "$(du -sb "$WORK" | cut -f1)" "Size of the last local database backup"
fi
cm_ok "backup $TS finished in $((SECONDS - STARTED))s"
