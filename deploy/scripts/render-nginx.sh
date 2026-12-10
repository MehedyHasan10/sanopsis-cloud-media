#!/usr/bin/env bash
# Renders the CloudMedia Nginx site files from deploy/nginx/templates/*.conf.template into
# deploy/nginx/sites/ using the values in .env.prod (envsubst, restricted to CloudMedia variables
# so Nginx's own $variables are left untouched).
#
# It NEVER touches /etc/nginx: it only prints the commands to review, test and enable the sites.
#
# Usage: render-nginx.sh [--env-file FILE] [--out DIR] [--snippets-dir DIR] [--nginx-version X.Y.Z]
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/lib.sh
source "$SCRIPT_DIR/lib.sh"

OUT_DIR=$DEPLOY_DIR/nginx/sites
TEMPLATE_DIR=$DEPLOY_DIR/nginx/templates
SNIPPETS_DIR_ARG=''
NGINX_VERSION_ARG=''

while (($#)); do
  case $1 in
    --env-file) ENV_FILE=$2; shift 2 ;;
    --out) OUT_DIR=$2; shift 2 ;;
    --snippets-dir) SNIPPETS_DIR_ARG=$2; shift 2 ;;
    --nginx-version) NGINX_VERSION_ARG=$2; shift 2 ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    *) cm_die "unknown argument: $1" ;;
  esac
done

cm_require_cmd envsubst
cm_load_env "$ENV_FILE"

# ---- defaults -----------------------------------------------------------------------------------
: "${NGINX_LOG_DIR:=/var/log/nginx/cloudmedia}"
: "${NGINX_ENABLE_IPV6:=auto}"
: "${NGINX_HTTP2_STYLE:=auto}"
: "${NGINX_ENABLE_BROTLI:=false}"
: "${HSTS_MAX_AGE:=31536000}"
: "${HSTS_INCLUDE_SUBDOMAINS:=false}"
: "${NGINX_UPLOAD_MAX_BODY:=5200m}"
: "${NGINX_UPLOAD_PART_MAX_BODY:=128m}"
: "${NGINX_API_MAX_BODY:=4m}"
: "${NGINX_WEB_MAX_BODY:=10m}"
: "${NGINX_AUTH_RATE:=10r/m}" "${NGINX_AUTH_BURST:=10}"
: "${NGINX_API_RATE:=50r/s}" "${NGINX_API_BURST:=200}"
: "${NGINX_UPLOAD_RATE:=20r/s}" "${NGINX_UPLOAD_BURST:=100}"
: "${NGINX_MEDIA_RATE:=300r/s}" "${NGINX_MEDIA_BURST:=1000}"
: "${NGINX_WEB_RATE:=50r/s}" "${NGINX_WEB_BURST:=300}"
: "${API_HOST_PORT:=4000}" "${WEB_HOST_PORT:=3000}" "${GRAFANA_HOST_PORT:=3001}"
: "${DELIVERY_HOST_PORT_RANGE:=4100-4101}"
: "${CF_AUTHENTICATED_ORIGIN_PULLS:=false}"
: "${GRAFANA_NGINX_LOCATION:=false}"
: "${GRAFANA_HTPASSWD_FILE:=/etc/nginx/cloudmedia-grafana.htpasswd}"
: "${SSL_CERTIFICATE:=/etc/ssl/cloudmedia/origin.pem}"
: "${SSL_CERTIFICATE_KEY:=/etc/ssl/cloudmedia/origin.key}"
SNIPPETS_DIR=${SNIPPETS_DIR_ARG:-${NGINX_SNIPPETS_DIR:-${CLOUDMEDIA_DIR:-$DEPLOY_DIR}/nginx/snippets}}

# ---- validation: values end up inside nginx.conf, so reject anything that could inject ---------
host_re='^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
check() { # check NAME REGEX
  local name=$1 re=$2 val=${!1-}
  [[ $val =~ $re ]] || cm_die "invalid $name='$val' (expected $re)"
}
for v in WEB_HOST API_HOST MEDIA_HOST; do
  [[ -n ${!v-} ]] || cm_die "$v must be set in $ENV_FILE"
  check "$v" "$host_re"
done
for v in ADMIN_HOST DOCS_HOST STATUS_HOST; do
  [[ -z ${!v-} ]] || check "$v" "$host_re"
done
for h in ${MEDIA_EXTRA_SERVER_NAMES:-}; do
  [[ $h =~ $host_re ]] || cm_die "invalid host in MEDIA_EXTRA_SERVER_NAMES: $h"
done
for v in NGINX_AUTH_RATE NGINX_API_RATE NGINX_UPLOAD_RATE NGINX_MEDIA_RATE NGINX_WEB_RATE; do
  check "$v" '^[0-9]+r/[sm]$'
done
for v in NGINX_AUTH_BURST NGINX_API_BURST NGINX_UPLOAD_BURST NGINX_MEDIA_BURST NGINX_WEB_BURST \
  API_HOST_PORT WEB_HOST_PORT GRAFANA_HOST_PORT HSTS_MAX_AGE; do
  check "$v" '^[0-9]+$'
done
for v in NGINX_UPLOAD_MAX_BODY NGINX_UPLOAD_PART_MAX_BODY NGINX_API_MAX_BODY NGINX_WEB_MAX_BODY; do
  check "$v" '^[0-9]+[kKmMgG]?$'
done
check DELIVERY_HOST_PORT_RANGE '^[0-9]+(-[0-9]+)?$'
path_re='^/[A-Za-z0-9._/@+-]+$'
for v in NGINX_LOG_DIR SSL_CERTIFICATE SSL_CERTIFICATE_KEY GRAFANA_HTPASSWD_FILE CF_ORIGIN_PULL_CA; do
  [[ -z ${!v-} ]] || check "$v" "$path_re"
done
[[ $SNIPPETS_DIR =~ $path_re ]] || cm_die "snippets directory must be an absolute path without spaces: $SNIPPETS_DIR"

# ---- feature switches ---------------------------------------------------------------------------
version_ge() { [[ $(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1) == "$2" ]]; }

nginx_version=$NGINX_VERSION_ARG
if [[ -z $nginx_version ]] && command -v nginx >/dev/null 2>&1; then
  nginx_version=$(nginx -v 2>&1 | sed -n 's#.*nginx/\([0-9.]*\).*#\1#p')
fi
# HTTP/2 to the origin. nginx >= 1.25.1 enables it per server ("http2 on;"). Before that it is a
# property of the shared listening socket ("listen 443 ssl http2"), which would silently switch
# the EXISTING sites on *:443 to HTTP/2 as well, so "auto" leaves it off there (Cloudflare still
# serves HTTP/2 and HTTP/3 to browsers). Use NGINX_HTTP2_STYLE=listen only if the existing sites
# already listen with http2.
http2_style=$NGINX_HTTP2_STYLE
if [[ $http2_style == auto ]]; then
  if [[ -z $nginx_version ]]; then
    cm_warn "nginx not found and --nginx-version not given: assuming nginx >= 1.25.1 (\"http2 on;\")"
    http2_style=directive
  elif version_ge "$nginx_version" 1.25.1; then
    http2_style=directive
  else
    http2_style=off
    cm_warn "nginx $nginx_version < 1.25.1: origin HTTP/2 left off so the existing sites on :443 are unaffected (NGINX_HTTP2_STYLE=listen to override)"
  fi
fi
case $http2_style in
  directive) CM_LISTEN_HTTP2='' CM_HTTP2_DIRECTIVE='    http2 on;' ;;
  listen) CM_LISTEN_HTTP2=' http2' CM_HTTP2_DIRECTIVE='' ;;
  off) CM_LISTEN_HTTP2='' CM_HTTP2_DIRECTIVE='' ;;
  *) cm_die "NGINX_HTTP2_STYLE must be auto, directive, listen or off" ;;
esac

ipv6=$NGINX_ENABLE_IPV6
if [[ $ipv6 == auto ]]; then
  if [[ -f /proc/net/if_inet6 ]]; then ipv6=true; else ipv6=false; fi
fi
if [[ $ipv6 == true ]]; then
  CM_LISTEN_80_V6='    listen [::]:80;'
  CM_LISTEN_443_V6="    listen [::]:443 ssl${CM_LISTEN_HTTP2};"
else
  CM_LISTEN_80_V6='' CM_LISTEN_443_V6=''
fi

CM_HSTS="max-age=${HSTS_MAX_AGE}"
[[ $HSTS_INCLUDE_SUBDOMAINS == true ]] && CM_HSTS+='; includeSubDomains'

CM_ORIGIN_PULL=''
if [[ $CF_AUTHENTICATED_ORIGIN_PULLS == true ]]; then
  [[ -n ${CF_ORIGIN_PULL_CA:-} ]] || cm_die "CF_ORIGIN_PULL_CA is required when CF_AUTHENTICATED_ORIGIN_PULLS=true"
  CM_ORIGIN_PULL="    # Cloudflare Authenticated Origin Pulls: only Cloudflare can complete the TLS handshake.
    ssl_client_certificate ${CF_ORIGIN_PULL_CA};
    ssl_verify_client on;"
fi

CM_BROTLI=''
[[ $NGINX_ENABLE_BROTLI == true ]] && CM_BROTLI="    include ${SNIPPETS_DIR}/cloudmedia-brotli.conf;"

CM_DELIVERY_SERVERS=''
for p in $(cm_port_range "$DELIVERY_HOST_PORT_RANGE"); do
  CM_DELIVERY_SERVERS+="    server 127.0.0.1:${p} max_fails=3 fail_timeout=10s;"$'\n'
done
CM_DELIVERY_SERVERS=${CM_DELIVERY_SERVERS%$'\n'}

CM_ADMIN_ACCESS='    # Admin allowlist disabled (ADMIN_ALLOW_CIDRS empty).'
if [[ -n ${ADMIN_ALLOW_CIDRS:-} ]]; then
  CM_ADMIN_ACCESS='    # Only these client networks may open the admin host (ADMIN_ALLOW_CIDRS).'
  IFS=',' read -r -a cidrs <<<"$ADMIN_ALLOW_CIDRS"
  for c in "${cidrs[@]}"; do
    c=${c//[[:space:]]/}
    [[ -z $c ]] && continue
    [[ $c =~ ^[0-9A-Fa-f:.]+(/[0-9]{1,3})?$ ]] || cm_die "invalid CIDR in ADMIN_ALLOW_CIDRS: $c"
    CM_ADMIN_ACCESS+=$'\n'"    allow ${c};"
  done
  CM_ADMIN_ACCESS+=$'\n''    deny all;'
fi

CM_GRAFANA_LOCATION='    # Grafana is only reachable through an SSH tunnel (GRAFANA_NGINX_LOCATION=false).'
if [[ $GRAFANA_NGINX_LOCATION == true ]]; then
  [[ -n ${ADMIN_HOST:-} ]] || cm_die "GRAFANA_NGINX_LOCATION=true requires ADMIN_HOST"
  # shellcheck disable=SC2089  # literal nginx configuration text, not shell words
  CM_GRAFANA_LOCATION="    # Grafana (monitoring) behind HTTP basic auth, then Grafana's own login.
    location ^~ /grafana/ {
        auth_basic \"CloudMedia monitoring\";
        auth_basic_user_file ${GRAFANA_HTPASSWD_FILE};
        limit_req zone=cm_web burst=${NGINX_WEB_BURST} nodelay;
        proxy_pass http://cloudmedia_grafana;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Request-Id \$request_id;
        # Do not forward the basic-auth credentials to Grafana.
        proxy_set_header Authorization \"\";
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$cm_connection_upgrade;
        proxy_read_timeout 300s;
    }"
fi

media_names="$MEDIA_HOST${MEDIA_EXTRA_SERVER_NAMES:+ $MEDIA_EXTRA_SERVER_NAMES}"
CM_MEDIA_SERVER_NAMES=$media_names
CM_SNIPPETS=$SNIPPETS_DIR

# shellcheck disable=SC2090
export CM_LISTEN_HTTP2 CM_HTTP2_DIRECTIVE CM_LISTEN_80_V6 CM_LISTEN_443_V6 CM_HSTS CM_ORIGIN_PULL \
  CM_BROTLI CM_DELIVERY_SERVERS CM_ADMIN_ACCESS CM_GRAFANA_LOCATION CM_MEDIA_SERVER_NAMES CM_SNIPPETS \
  NGINX_LOG_DIR NGINX_UPLOAD_MAX_BODY NGINX_UPLOAD_PART_MAX_BODY NGINX_API_MAX_BODY NGINX_WEB_MAX_BODY \
  NGINX_AUTH_RATE NGINX_AUTH_BURST NGINX_API_RATE NGINX_API_BURST NGINX_UPLOAD_RATE NGINX_UPLOAD_BURST \
  NGINX_MEDIA_RATE NGINX_MEDIA_BURST NGINX_WEB_RATE NGINX_WEB_BURST API_HOST_PORT WEB_HOST_PORT \
  GRAFANA_HOST_PORT WEB_HOST API_HOST MEDIA_HOST ADMIN_HOST DOCS_HOST STATUS_HOST

# Only these names are substituted; everything else ($host, $request_id, ...) stays literal.
# shellcheck disable=SC2016  # envsubst SHELL-FORMAT: must stay unexpanded
SUBST_VARS='${CM_GENERATED_HEADER} ${CM_SSL_CERT} ${CM_SSL_KEY} ${CM_LISTEN_HTTP2} ${CM_HTTP2_DIRECTIVE}
${CM_LISTEN_80_V6} ${CM_LISTEN_443_V6} ${CM_HSTS} ${CM_ORIGIN_PULL} ${CM_BROTLI} ${CM_DELIVERY_SERVERS}
${CM_ADMIN_ACCESS} ${CM_GRAFANA_LOCATION} ${CM_MEDIA_SERVER_NAMES} ${CM_SNIPPETS} ${NGINX_LOG_DIR}
${NGINX_UPLOAD_MAX_BODY} ${NGINX_UPLOAD_PART_MAX_BODY} ${NGINX_API_MAX_BODY} ${NGINX_WEB_MAX_BODY}
${NGINX_AUTH_RATE} ${NGINX_AUTH_BURST} ${NGINX_API_RATE} ${NGINX_API_BURST} ${NGINX_UPLOAD_RATE}
${NGINX_UPLOAD_BURST} ${NGINX_MEDIA_RATE} ${NGINX_MEDIA_BURST} ${NGINX_WEB_RATE} ${NGINX_WEB_BURST}
${API_HOST_PORT} ${WEB_HOST_PORT} ${GRAFANA_HOST_PORT} ${WEB_HOST} ${API_HOST} ${MEDIA_HOST}
${ADMIN_HOST} ${DOCS_HOST} ${STATUS_HOST}'

mkdir -p "$OUT_DIR"
rendered=()
missing_certs=()

# render TEMPLATE_NAME OUTPUT_NAME CERT_PREFIX(optional)
render() {
  local template=$TEMPLATE_DIR/$1 out=$OUT_DIR/$2 prefix=${3:-} tmp cert_var key_var
  [[ -f $template ]] || cm_die "missing template $template"
  if [[ -n $prefix ]]; then
    cert_var=${prefix}_SSL_CERTIFICATE key_var=${prefix}_SSL_CERTIFICATE_KEY
    export CM_SSL_CERT=${!cert_var:-$SSL_CERTIFICATE}
    export CM_SSL_KEY=${!key_var:-$SSL_CERTIFICATE_KEY}
    [[ $CM_SSL_CERT =~ $path_re && $CM_SSL_KEY =~ $path_re ]] || cm_die "invalid certificate path for $prefix"
    [[ -r $CM_SSL_CERT ]] || missing_certs+=("$CM_SSL_CERT")
    [[ -r $CM_SSL_KEY ]] || missing_certs+=("$CM_SSL_KEY")
  else
    export CM_SSL_CERT='' CM_SSL_KEY=''
  fi
  local now
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  export CM_GENERATED_HEADER="# Generated by deploy/scripts/render-nginx.sh on ${now} from templates/$1.
# Do not edit: change .env.prod (or the template) and re-render."
  tmp=$(mktemp "$out.XXXXXX")
  envsubst "$SUBST_VARS" <"$template" >"$tmp"
  if grep -nE '\$\{[A-Z_][A-Z0-9_]*\}' "$tmp" >&2; then
    rm -f "$tmp"
    cm_die "unrendered placeholder left in $2 (see above)"
  fi
  chmod 0644 "$tmp"
  mv -f "$tmp" "$out"
  rendered+=("$out")
}

# Remove previously generated files so a host that was emptied in .env.prod disappears.
rm -f "$OUT_DIR"/00-cloudmedia-http.conf "$OUT_DIR"/cloudmedia-*.conf

render 00-cloudmedia-http.conf.template 00-cloudmedia-http.conf
render cloudmedia-dashboard.conf.template cloudmedia-dashboard.conf WEB
render cloudmedia-api.conf.template cloudmedia-api.conf API
render cloudmedia-media.conf.template cloudmedia-media.conf MEDIA
[[ -n ${ADMIN_HOST:-} ]] && render cloudmedia-admin.conf.template cloudmedia-admin.conf ADMIN
[[ -n ${DOCS_HOST:-} ]] && render cloudmedia-docs.conf.template cloudmedia-docs.conf DOCS
[[ -n ${STATUS_HOST:-} ]] && render cloudmedia-status.conf.template cloudmedia-status.conf STATUS

cm_ok "rendered ${#rendered[@]} files into $OUT_DIR (nginx ${nginx_version:-unknown}, http2=$http2_style, ipv6=$ipv6)"
for f in "${rendered[@]}"; do printf '  %s\n' "$f" >&2; done
if ((${#missing_certs[@]})); then
  cm_warn "certificate files not readable yet (nginx -t will fail until they exist):"
  printf '  %s\n' "${missing_certs[@]}" | sort -u >&2
fi
if [[ $GRAFANA_NGINX_LOCATION == true && ! -r $GRAFANA_HTPASSWD_FILE ]]; then
  cm_warn "create $GRAFANA_HTPASSWD_FILE first (see docs/DEPLOYMENT.md, Grafana)"
fi

cat >&2 <<EOF

Nothing under /etc/nginx was changed. To enable the sites (requires your approval):

  1. Review the files:          less $OUT_DIR/*.conf
  2. Snippets they include:     $SNIPPETS_DIR
  3. Log directory:             sudo install -d -m 0755 -o root -g adm $NGINX_LOG_DIR
  4. Link them (new files only, existing sites are untouched):
EOF
for f in "${rendered[@]}"; do
  printf '       sudo ln -s %s /etc/nginx/sites-enabled/%s\n' "$f" "$(basename "$f")" >&2
done
cat >&2 <<EOF
  5. Test the whole configuration: sudo nginx -t
  6. Only if the test passes:      sudo systemctl reload nginx
     If it fails, remove the links you just created and reload nothing:
       sudo rm /etc/nginx/sites-enabled/00-cloudmedia-http.conf /etc/nginx/sites-enabled/cloudmedia-*.conf
EOF
