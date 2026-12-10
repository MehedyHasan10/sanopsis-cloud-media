#!/usr/bin/env bash
# Proves that a database backup can be restored: restores it into a throwaway PostgreSQL
# container (no network, deleted afterwards) and runs sanity queries against the manifest.
#
#   sudo /opt/cloudmedia/scripts/verify-backup.sh [latest|<timestamp>|<dir>] [--identity FILE]
#
# Checks: SHA256SUMS, pg_restore without errors, extensions present, migrations applied and none
# failed, row counts close to the counts recorded at backup time, referential sanity, at least
# one super admin. Exit code 0 = restorable. Writes cloudmedia_backup_verify_* textfile metrics.
set -Eeuo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

BACKUP=latest
IDENTITY=''
while (($#)); do
  case $1 in
    --identity) IDENTITY=$2; shift 2 ;;
    --env-file) ENV_FILE=$2; shift 2 ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) cm_die "unknown option $1" ;;
    *) BACKUP=$1; shift ;;
  esac
done

cm_require_cmd docker sha256sum
cm_load_env "$ENV_FILE"
umask 077
BACKUP_ROOT=${BACKUP_ROOT:-${DATA_ROOT:-/srv/cloudmedia}/backups}
IMAGE=${POSTGRES_IMAGE:-pgvector/pgvector:1.0.0-pg17}

case $BACKUP in
  latest) DIR=$(find "$BACKUP_ROOT/scripted" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n1) ;;
  /*) DIR=$BACKUP ;;
  *) DIR=$BACKUP_ROOT/scripted/$BACKUP ;;
esac
[[ -n ${DIR:-} && -d $DIR ]] || cm_die "backup not found: ${DIR:-$BACKUP}"
cm_log "verifying $DIR"

fail() {
  cm_write_metric cloudmedia_backup_verify_last_failure_timestamp_seconds "$(date +%s)" "Unix time of the last failed backup verification"
  cm_die "$*"
}

(cd "$DIR" && sha256sum --quiet -c SHA256SUMS) || fail "checksum mismatch in $DIR"
cm_ok "checksums"

WORK=$(mktemp -d "$BACKUP_ROOT/.verify.XXXXXX")
NAME="cloudmedia-verify-$$"
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

DUMP=$DIR/cloudmedia.dump
if [[ ! -f $DUMP && -f $DUMP.age ]]; then
  cm_require_cmd age
  [[ -n $IDENTITY ]] || fail "dump is age-encrypted: pass --identity <file>"
  age -d -i "$IDENTITY" -o "$WORK/cloudmedia.dump" "$DUMP.age"
  DUMP=$WORK/cloudmedia.dump
elif [[ ! -f $DUMP && -f $DUMP.gpg ]]; then
  cm_require_cmd gpg
  gpg --batch --yes --output "$WORK/cloudmedia.dump" --decrypt "$DUMP.gpg"
  DUMP=$WORK/cloudmedia.dump
fi
[[ -f $DUMP ]] || fail "no database dump in $DIR"

cm_log "starting throwaway PostgreSQL ($IMAGE, no network)"
install -d -m 0777 "$WORK/pgdata"
docker run -d --name "$NAME" --network none \
  -e POSTGRES_PASSWORD="verify-$$" -e POSTGRES_DB=verify -e POSTGRES_USER=postgres \
  -v "$WORK/pgdata:/var/lib/postgresql/data" \
  --memory 2g --cpus 2 --security-opt no-new-privileges:true \
  "$IMAGE" postgres -c fsync=off -c full_page_writes=off -c synchronous_commit=off >/dev/null
for _ in $(seq 1 90); do
  docker exec "$NAME" pg_isready -U postgres -d verify -q 2>/dev/null && break
  sleep 2
done
docker exec "$NAME" pg_isready -U postgres -d verify -q || fail "throwaway PostgreSQL did not start"
# Entry-point initialisation restarts the server once; wait until it accepts queries.
for _ in $(seq 1 30); do
  docker exec "$NAME" psql -U postgres -d verify -Atc 'SELECT 1' >/dev/null 2>&1 && break
  sleep 2
done

q() { docker exec -i "$NAME" psql -v ON_ERROR_STOP=1 -U postgres -d verify -At -c "$1"; }

q 'CREATE ROLE cloudmedia;' >/dev/null
cm_log "restoring dump ($(du -h "$DUMP" | cut -f1))"
started=$SECONDS
docker exec -i "$NAME" pg_restore -U postgres -d verify --no-owner --no-privileges --exit-on-error <"$DUMP" ||
  fail "pg_restore reported errors"
cm_ok "restored in $((SECONDS - started))s"

errors=0
check() { # check DESCRIPTION CONDITION_RESULT(true/false)
  if [[ $2 == true ]]; then cm_ok "$1"; else
    cm_warn "FAILED: $1"
    errors=$((errors + 1))
  fi
}

ext=$(q "SELECT string_agg(extname, ',' ORDER BY extname) FROM pg_extension;")
check "extensions present (vector, pg_trgm): $ext" "$([[ ,$ext, == *,vector,* && ,$ext, == *,pg_trgm,* ]] && echo true || echo false)"

applied=$(q "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;")
failed=$(q "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL;")
check "no failed/unfinished migrations ($failed)" "$([[ $failed == 0 ]] && echo true || echo false)"
expected_migrations=''
if [[ -f $DIR/manifest.json ]]; then
  expected_migrations=$(sed -n 's/.*"migrationsApplied": *\([0-9]*\).*/\1/p' "$DIR/manifest.json")
fi
if [[ -n $expected_migrations ]]; then
  check "migrations applied: $applied (manifest: $expected_migrations)" "$([[ $applied == "$expected_migrations" ]] && echo true || echo false)"
else
  check "migrations applied: $applied" "$([[ $applied -gt 0 ]] && echo true || echo false)"
fi

orphans=$(q 'SELECT count(*) FROM "Asset" a LEFT JOIN "Project" p ON p.id = a."projectId" WHERE p.id IS NULL;' 2>/dev/null || echo error)
check "assets without project: $orphans" "$([[ $orphans == 0 ]] && echo true || echo false)"
admins=$(q "SELECT count(*) FROM \"User\" WHERE \"platformRole\" = 'SUPER_ADMIN';" 2>/dev/null || echo error)
if [[ $admins == 0 ]]; then cm_warn "no SUPER_ADMIN user in this backup"; else cm_ok "super admins: $admins"; fi

# Row counts: the manifest is taken right after the dump, so busy tables may differ slightly.
if [[ -f $DIR/manifest.json ]]; then
  while IFS=: read -r table expected; do
    table=${table//[\" ]/}
    expected=${expected//[^0-9]/}
    [[ -n $table && -n $expected ]] || continue
    actual=$(q "SELECT count(*) FROM \"${table//\"/}\";" 2>/dev/null || echo missing)
    if [[ $actual == missing ]]; then
      check "table $table exists" false
      continue
    fi
    diff=$((actual > expected ? actual - expected : expected - actual))
    tolerance=$((expected / 100 > 100 ? expected / 100 : 100))
    if ((expected > 0 && actual == 0)); then
      check "table $table: $actual rows (manifest $expected)" false
    elif ((diff > tolerance)); then
      check "table $table: $actual rows (manifest $expected, beyond tolerance $tolerance)" false
    fi
  done < <(sed -n '/"tables"/,/}/p' "$DIR/manifest.json" | grep -E '^ *"[^"]+": *[0-9]+')
  cm_ok "row counts compared with manifest.json"
fi

for t in User Organization Project Asset; do
  n=$(q "SELECT count(*) FROM \"$t\";" 2>/dev/null || echo '?')
  printf '  %-14s %s rows\n' "$t" "$n" >&2
done

if ((errors > 0)); then
  fail "$errors check(s) failed for $DIR"
fi
cm_write_metric cloudmedia_backup_verify_last_success_timestamp_seconds "$(date +%s)" "Unix time of the last successful backup verification"
cm_ok "backup $(basename "$DIR") is restorable"
