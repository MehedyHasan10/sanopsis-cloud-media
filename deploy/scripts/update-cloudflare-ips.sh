#!/usr/bin/env bash
# Refreshes the Cloudflare edge ranges in nginx/snippets/cloudmedia-cloudflare-realip.conf from
# https://www.cloudflare.com/ips-v4 and /ips-v6. Prints a diff; then run `sudo nginx -t` and
# reload Nginx yourself. Usage: update-cloudflare-ips.sh [--check]  (--check: diff only)
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"
cm_require_cmd curl awk diff

SNIPPET=$DEPLOY_DIR/nginx/snippets/cloudmedia-cloudflare-realip.conf
[[ -f $SNIPPET ]] || cm_die "missing $SNIPPET"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsS --max-time 20 https://www.cloudflare.com/ips-v4 >"$tmp/v4"
curl -fsS --max-time 20 https://www.cloudflare.com/ips-v6 >"$tmp/v6"
cidr='^[0-9A-Fa-f:.]+/[0-9]{1,3}$'
ranges=$(cat "$tmp/v4" <(echo) "$tmp/v6" | tr -d '\r' | awk 'NF' | grep -E "$cidr" || true)
(($(wc -l <<<"$ranges") >= 10)) || cm_die "unexpected answer from cloudflare.com (fewer than 10 ranges)"

awk -v ranges="$ranges" '
  /# BEGIN CLOUDFLARE RANGES/ { print; n = split(ranges, r, "\n"); for (i = 1; i <= n; i++) print "set_real_ip_from " r[i] ";"; skip = 1; next }
  /# END CLOUDFLARE RANGES/ { skip = 0 }
  !skip { print }
' "$SNIPPET" >"$tmp/new"

if diff -u "$SNIPPET" "$tmp/new"; then
  cm_ok "Cloudflare ranges are up to date"
  exit 0
fi
[[ ${1:-} == --check ]] && exit 1
install -m 0644 "$tmp/new" "$SNIPPET"
cm_ok "updated $SNIPPET; now run: sudo nginx -t && sudo systemctl reload nginx"
