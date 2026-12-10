#!/usr/bin/env bash
# Restores a CloudMedia backup made by backup.sh. Destructive: asks for explicit confirmation.
#
#   sudo /opt/cloudmedia/scripts/restore.sh [--backup <timestamp|dir|latest>] [--from-remote]
#                                           [--db] [--assets] [--assets-mode copy|sync]
#                                           [--identity <age identity file>] [--dry-run] [--yes]
#
#   --db            restore the database (default when neither --db nor --assets is given)
#   --assets        restore the object storage bucket from <dest>/assets/current
#   --assets-mode   copy (default: add/overwrite, never delete) or sync (make the bucket identical
#                   to the backup, deleting newer objects)
#   --from-remote   download <dest>/db/<timestamp> first (disaster recovery on a new server)
#   --dry-run       verify checksums and print every step without changing anything
#   --yes           skip the interactive prompt (automation only; never combine casually)
#
# Database restore is non-destructive for the old data: the dump is restored into a new database,
# then the current "cloudmedia" database is renamed to cloudmedia_pre_restore_<timestamp> and the
# restored one takes its name. Drop the old one when satisfied (see the final message).
set -Eeuo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

BACKUP=latest
FROM_REMOTE=false
DO_DB=false
DO_ASSETS=false
ASSETS_MODE=copy
IDENTITY=''
DRY_RUN=false
ASSUME_YES=false
while (($#)); do
  case $1 in
    --backup) BACKUP=$2; shift 2 ;;
    --from-remote) FROM_REMOTE=true; shift ;;
    --db) DO_DB=true; shift ;;
    --assets) DO_ASSETS=true; shift ;;
    --assets-mode) ASSETS_MODE=$2; shift 2 ;;
    --identity) IDENTITY=$2; shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    --yes) ASSUME_YES=true; shift ;;
    --env-file) ENV_FILE=$2; shift 2 ;;
    -h | --help) sed -n '2,21p' "$0"; exit 0 ;;
    *) cm_die "unknown argument: $1" ;;
  esac
done
[[ $DO_DB == true || $DO_ASSETS == true ]] || DO_DB=true
[[ $ASSETS_MODE == copy || $ASSETS_MODE == sync ]] || cm_die "--assets-mode must be copy or sync"

cm_require_cmd docker sha256sum flock
cm_load_env "$ENV_FILE"
umask 077
BACKUP_ROOT=${BACKUP_ROOT:-${DATA_ROOT:-/srv/cloudmedia}/backups}
DEST=$(cm_backup_dest)

run() {
  if [[ $DRY_RUN == true ]]; then
    printf '[dry-run] %s\n' "$*" >&2
  else
    "$@"
  fi
}

exec 8>"$BACKUP_ROOT/.backup.lock"
flock -n 8 || cm_die "a backup or restore is already running"

# ---- locate the backup --------------------------------------------------------------------------
if [[ $FROM_REMOTE == true ]]; then
  [[ -n $DEST ]] || cm_die "--from-remote needs BACKUP_TARGET configured in .env.prod"
  if [[ $BACKUP == latest ]]; then
    BACKUP=$(cm_rclone lsf --dirs-only "$DEST/db" | tr -d '/\r' | grep -E '^20[0-9T]+Z$' | sort | tail -n1)
    [[ -n $BACKUP ]] || cm_die "no backups found in $DEST/db"
  fi
  [[ $BACKUP =~ ^20[0-9]{6}T[0-9]{6}Z$ ]] || cm_die "--from-remote needs a timestamp (YYYYMMDDTHHMMSSZ)"
  cm_log "downloading $DEST/db/$BACKUP"
  install -d -m 0700 "$BACKUP_ROOT/scripted/$BACKUP"
  cm_rclone copy "$DEST/db/$BACKUP" "/backups/scripted/$BACKUP" --stats-one-line -v
fi
case $BACKUP in
  latest) DIR=$(find "$BACKUP_ROOT/scripted" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n1) ;;
  /*) DIR=$BACKUP ;;
  *) DIR=$BACKUP_ROOT/scripted/$BACKUP ;;
esac
[[ -n ${DIR:-} && -d $DIR ]] || cm_die "backup not found: ${DIR:-$BACKUP}"
TS=$(basename "$DIR")
cm_log "using backup $DIR"

# ---- verify -------------------------------------------------------------------------------------
[[ -f $DIR/SHA256SUMS ]] || cm_die "$DIR/SHA256SUMS missing"
(cd "$DIR" && sha256sum --quiet -c SHA256SUMS) || cm_die "checksum verification FAILED for $DIR"
cm_ok "checksums verified"

WORKTMP=$(mktemp -d "$BACKUP_ROOT/.restore.XXXXXX")
cleanup() { rm -rf "$WORKTMP"; }
trap cleanup EXIT

decrypt() { # decrypt <base name> -> prints the plaintext path
  local base=$1
  if [[ -f $DIR/$base ]]; then
    printf '%s' "$DIR/$base"
  elif [[ -f $DIR/$base.age ]]; then
    cm_require_cmd age
    [[ -n $IDENTITY ]] || cm_die "$base is age-encrypted: pass --identity <age identity file>"
    age -d -i "$IDENTITY" -o "$WORKTMP/$base" "$DIR/$base.age"
    printf '%s' "$WORKTMP/$base"
  elif [[ -f $DIR/$base.gpg ]]; then
    cm_require_cmd gpg
    gpg --batch --yes --output "$WORKTMP/$base" --decrypt "$DIR/$base.gpg"
    printf '%s' "$WORKTMP/$base"
  else
    cm_die "$base not found in $DIR"
  fi
}

DUMP=''
if [[ $DO_DB == true ]]; then
  DUMP=$(decrypt cloudmedia.dump)
  [[ -n $(cm_compose ps --status running -q postgres 2>/dev/null) ]] || cm_die "the postgres container must be running (docker compose up -d postgres)"
  cm_compose exec -T postgres pg_restore --list <"$DUMP" >/dev/null || cm_die "pg_restore cannot read $DUMP"
  cm_ok "database archive readable"
fi
if [[ $DO_ASSETS == true ]]; then
  [[ -n $DEST ]] || cm_die "--assets needs BACKUP_TARGET configured (the asset mirror lives off-host)"
fi

# ---- confirmation -------------------------------------------------------------------------------
cat >&2 <<EOF

About to restore backup $TS on $(hostname):
  database : $([[ $DO_DB == true ]] && echo "YES - current DB kept as cloudmedia_pre_restore_$TS" || echo no)
  assets   : $([[ $DO_ASSETS == true ]] && echo "YES - $DEST/assets/current -> cm:${S3_BUCKET:-cloudmedia} (mode: $ASSETS_MODE)" || echo no)
  The application containers (api, delivery, workers, web) are stopped during the restore.
EOF
if [[ $DRY_RUN == true ]]; then
  cm_log "dry run: no changes will be made"
elif [[ $ASSUME_YES != true ]]; then
  [[ -t 0 ]] || cm_die "refusing to restore without a terminal; pass --yes for automation"
  read -r -p "Type 'restore $TS' to continue: " answer
  [[ $answer == "restore $TS" ]] || cm_die "aborted"
fi

APP_SERVICES=(api delivery worker-media worker-general web)
[[ ,${COMPOSE_PROFILES:-}, == *,ai,* ]] && APP_SERVICES+=(ai)
restart_apps() {
  cm_log "starting application containers"
  cm_compose up -d --no-build "${APP_SERVICES[@]}" || true
}

cm_log "stopping application containers"
run cm_compose stop "${APP_SERVICES[@]}"
[[ $DRY_RUN == true ]] || trap 'cleanup; cm_warn "restore failed; restarting the applications on the previous data"; restart_apps' ERR

psql_admin() { cm_compose exec -T postgres psql -v ON_ERROR_STOP=1 -U cloudmedia -d postgres -At "$@"; }

# ---- database -----------------------------------------------------------------------------------
if [[ $DO_DB == true ]]; then
  NEWDB="cloudmedia_restore_${TS,,}"
  OLDDB="cloudmedia_pre_restore_${TS,,}"
  cm_log "restoring into temporary database $NEWDB"
  run psql_admin -c "DROP DATABASE IF EXISTS \"$NEWDB\";"
  run psql_admin -c "CREATE DATABASE \"$NEWDB\" OWNER cloudmedia;"
  if [[ $DRY_RUN == false ]]; then
    cm_compose exec -T postgres pg_restore -U cloudmedia -d "$NEWDB" --no-owner --exit-on-error <"$DUMP"
  else
    run pg_restore -d "$NEWDB" "<" "$DUMP"
  fi
  cm_log "swapping databases (old one kept as $OLDDB)"
  run psql_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'cloudmedia' AND pid <> pg_backend_pid();"
  run psql_admin -c "ALTER DATABASE cloudmedia RENAME TO \"$OLDDB\";"
  run psql_admin -c "ALTER DATABASE \"$NEWDB\" RENAME TO cloudmedia;"
  cm_ok "database restored"
fi

# ---- assets -------------------------------------------------------------------------------------
if [[ $DO_ASSETS == true ]]; then
  cm_log "restoring objects ($ASSETS_MODE) $DEST/assets/current -> cm:${S3_BUCKET:-cloudmedia}"
  run cm_rclone "$ASSETS_MODE" "$DEST/assets/current" "cm:${S3_BUCKET:-cloudmedia}" \
    --fast-list --transfers 8 --checkers 16 --stats-one-line --stats 60s -v
  cm_ok "objects restored"
fi

# ---- restart ------------------------------------------------------------------------------------
trap cleanup EXIT
trap - ERR
if [[ $DRY_RUN == false ]]; then
  # Cached derivatives and queue state refer to the old data: clear Redis caches is optional;
  # the app re-validates derivatives against the database.
  restart_apps
  cm_wait_healthy "${HEALTH_TIMEOUT:-420}" "${APP_SERVICES[@]}" || cm_warn "applications are not healthy yet: docker compose logs"
fi

cat >&2 <<EOF

Restore of $TS finished. Verify the platform (docs/DEPLOYMENT.md, verification checklist).
$([[ $DO_DB == true ]] && echo "The previous database is kept as $OLDDB. When satisfied:
  docker compose --env-file $ENV_FILE -f $COMPOSE_FILE_PATH exec postgres dropdb -U cloudmedia \"$OLDDB\"")
EOF
