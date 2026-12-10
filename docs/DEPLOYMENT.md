# CloudMedia — Deployment guide

Production target: **one Ubuntu 24.04 LTS server** (32 GB RAM, 500 GB disk, 8+ vCPU) that already
runs **Nginx** for other applications, behind **Cloudflare** (DNS + CDN, HTTPS). CloudMedia runs in
Docker Compose; the existing Nginx is the only public entry point.

Ground rules this guide follows:

* **Nothing existing is modified.** CloudMedia lives in `/opt/cloudmedia` (compose project
  `cloudmedia`), its data in `/srv/cloudmedia`, and its Nginx configuration is a set of **new** site
  files that you enable yourself after `nginx -t`. No existing site, database or service is touched.
* **Only Nginx is public.** Application ports bind to `127.0.0.1`; PostgreSQL, Redis, SeaweedFS,
  ClamAV, Gotenberg, gRPC, Prometheus exporters are never published.
* **No hardcoded domains.** Every hostname is a variable in `/opt/cloudmedia/.env.prod`.

Contents: [1 Architecture](#1-what-gets-deployed) · [2 Prerequisites](#2-prerequisites) ·
[3 Resources](#3-detect-resources-and-size-the-stack) · [4 Install](#4-install) ·
[5 Configuration](#5-configure-envprod) · [6 DNS & Cloudflare](#6-dns-and-cloudflare) ·
[7 TLS certificates](#7-tls-certificates) · [8 Nginx](#8-enable-the-nginx-sites) ·
[9 First start](#9-first-start-migrations-and-seed) · [10 Verification](#10-verification-checklist) ·
[11 CI/CD](#11-automated-deployments-github-actions) · [12 Windows development](#12-local-development-on-windows-vs-code)

---

## 1. What gets deployed

```
Internet ── Cloudflare (proxied, TLS) ── host Nginx :443 ─┬─ cloud. / admin. / docs. / status. ─▶ 127.0.0.1:3000  web
                                                          ├─ api.cloud.                       ─▶ 127.0.0.1:4000  api
                                                          └─ media.  (+ custom domains)       ─▶ 127.0.0.1:4100-4101 delivery ×2
Docker network "data" (internal, no egress):  postgres · redis · seaweedfs · gotenberg
Docker network "backend":                     api · delivery · worker-media · worker-general · web · clamav · ai
Docker network "monitoring":                  prometheus (127.0.0.1:9090) · grafana (127.0.0.1:3001) · exporters
```

| Path | Content |
|---|---|
| `/opt/cloudmedia/compose.prod.yaml` | the stack (copy of `deploy/compose.prod.yaml`) |
| `/opt/cloudmedia/.env.prod` | all configuration and secrets (mode 600, root) |
| `/opt/cloudmedia/nginx/{templates,snippets,sites}` | Nginx templates, shared snippets, rendered sites |
| `/opt/cloudmedia/scripts/` | `install.sh`, `render-nginx.sh`, `deploy.sh`, `rollback.sh`, `backup.sh`, `restore.sh`, `verify-backup.sh` |
| `/opt/cloudmedia/.last-good-tag` | image tag of the last healthy deployment (rollback target) |
| `/srv/cloudmedia/postgres` | PostgreSQL data (uid 999) |
| `/srv/cloudmedia/redis` | Redis AOF/RDB (uid 999) |
| `/srv/cloudmedia/seaweedfs` | object storage volumes — the bulk of the disk (uid 1000) |
| `/srv/cloudmedia/tmp/{api,delivery,worker-media,worker-general}` | disk-backed temp files (uploads, PDF/video work) |
| `/srv/cloudmedia/ai-models` | AI model cache (uid 10001, profile `ai`) |
| `/srv/cloudmedia/backups/{scripted,app}` | local backups (script / in-app) |
| `/srv/cloudmedia/{prometheus,grafana,metrics}` | monitoring data, node-exporter textfile metrics |
| `/var/log/nginx/cloudmedia/*.log` | Nginx JSON access/error logs of the CloudMedia hosts |

Containers: `postgres` (pgvector, PG 17), `redis` (AOF, `noeviction`, password), `seaweedfs`
(S3 gateway), `clamav`, `gotenberg` (profile `docs`), `api`, `delivery` (2 replicas),
`worker-media` (queues `video,document`), `worker-general` (all other queues), `web`, `ai`
(profile `ai`), `prometheus`, `grafana`, `node-exporter`, `postgres-exporter`, `redis-exporter`
(profile `monitoring`), `alertmanager` (profile `alerting`), `rclone` (profile `tools`, backups).

## 2. Prerequisites

* Ubuntu 24.04 with `sudo`, the existing Nginx, outbound Internet (image pulls, ClamAV signatures).
* DNS for your zone(s) managed in Cloudflare.
* A container registry holding the images (GHCR via the release workflow, see §11).

Install Docker Engine + Compose plugin from Docker's repository (skip if Docker is already
installed — check `docker version` and `docker compose version`, Compose **2.24+** is required):

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg gettext-base iproute2 openssl age
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

> If Docker is already used by other applications on this server, do **not** change
> `/etc/docker/daemon.json` for CloudMedia: log rotation and limits are set per container in
> `compose.prod.yaml`.

## 3. Detect resources and size the stack

```bash
nproc                      # vCPUs
free -g                    # RAM (GiB)
df -h /srv /var/lib/docker # disk for data and images
```

Defaults in `.env.prod` target **32 GB / 8 vCPU** and leave ~5 GB for the OS, Nginx and the
applications already on the server (memory limits sum to ~27 GB without the AI service). Scale with
these rules of thumb (N = `nproc`, M = RAM in GiB):

| Variable(s) | Default | Rule |
|---|---|---|
| `POSTGRES_CPUS` / `POSTGRES_MEM_LIMIT` | 4 / 6g | N/2 / ≈ M/5; `PG_SHARED_BUFFERS` ≈ 25 % of the limit, `PG_EFFECTIVE_CACHE_SIZE` ≈ 65 % |
| `WORKER_MEDIA_CPUS` / `WORKER_MEDIA_MEM_LIMIT` | 4 / 4g | N/2 / ≈ M/8 (one ffmpeg transcode ≈ 1–2 GB) |
| `WORKER_GENERAL_CPUS` / `_MEM_LIMIT` | 3 / 2g | ≈ 3N/8 |
| `DELIVERY_REPLICAS`, `DELIVERY_CPUS` / `_MEM_LIMIT` | 2, 2 / 1.5g each | replicas × CPUs ≈ N/2; extend `DELIVERY_HOST_PORT_RANGE` to one port per replica |
| `API_CPUS` / `API_MEM_LIMIT` | 2 / 1.5g | N/4 |
| `CLAMAV_MEM_LIMIT` | 3g | ≥ 3 GB (signature DB ≈ 1.5 GB, doubled during reloads) |
| `REDIS_MAXMEMORY` / `REDIS_MEM_LIMIT` | 1536mb / 2g | keep maxmemory ≈ 75 % of the limit |

**Concurrency follows the limits automatically**: with `TRANSFORM_CONCURRENCY=auto` and the default
queue concurrency, each process reads its cgroup limits (`/sys/fs/cgroup/cpu.max`,
`memory.max`) and sizes its Sharp semaphore and BullMQ workers from them (for example the video
queue gets `min(cpus/4, memory/3 GiB)` workers). Raise a container's CPUs to raise its parallelism,
or set an explicit number (`TRANSFORM_CONCURRENCY=6`) to override.

Disk (500 GB): `STORAGE_ORIGINALS_CAP_GB=300`, `STORAGE_DERIVED_CAP_GB=100`,
`STORAGE_TEMP_CAP_GB=20`, `STORAGE_RESERVED_FREE_GB=50` leave ~30 GB for the OS, PostgreSQL, Docker
images and local database backups. Lower them if the disk also hosts other applications.
`install.sh` warns when the allocation exceeds the disk. SeaweedFS uses 4 GB volumes
(`SEAWEED_VOLUME_SIZE_LIMIT_MB=4096`).

## 4. Install

```bash
git clone <your repository> ~/cloudmedia-src      # or copy the repository's deploy/ directory
cd ~/cloudmedia-src
sudo WEB_HOST=cloud.example.com API_HOST=api.cloud.example.com MEDIA_HOST=media.example.com \
     ADMIN_HOST=admin.cloud.example.com DOCS_HOST=docs.cloud.example.com \
     STATUS_HOST=status.cloud.example.com REGISTRY=ghcr.io/<your-org> \
     bash deploy/scripts/install.sh
```

`install.sh` is idempotent. It:

1. checks Ubuntu, Docker, Compose ≥ 2.24, required commands, CPU/RAM and free disk space (stops
   below 20 GiB free; `--min-free-gb N` overrides);
2. copies `deploy/` to `/opt/cloudmedia` (never overwriting `.env.prod`, rendered sites, rclone
   credentials or your `alertmanager.yml`);
3. creates `/opt/cloudmedia/.env.prod` **only if it does not exist**, with every `change_me`
   replaced by `openssl rand -hex` secrets (mode 600) and `NODE_EXPORTER_LISTEN` set to the docker0
   address;
4. creates `/srv/cloudmedia/*` with the ownership each container expects;
5. checks that the loopback ports (`API_HOST_PORT`, `WEB_HOST_PORT`, `DELIVERY_HOST_PORT_RANGE`,
   `GRAFANA_HOST_PORT`, `PROMETHEUS_HOST_PORT`, node-exporter) are free — **it stops if another
   program uses one**: change the port in `.env.prod` and re-run;
6. renders the Nginx sites into `/opt/cloudmedia/nginx/sites/` and **prints** the commands to enable
   them (it never touches `/etc/nginx` except creating the new log directory
   `/var/log/nginx/cloudmedia`);
7. installs `/etc/logrotate.d/cloudmedia-nginx` and the systemd backup units (not enabled).

Re-run it after every edit of `.env.prod` that changes hostnames, ports or certificates.

## 5. Configure `.env.prod`

Edit `/opt/cloudmedia/.env.prod` (template: [`deploy/.env.prod.example`](../deploy/.env.prod.example),
which documents every variable). Minimum:

| Setting | Value |
|---|---|
| `REGISTRY`, `IMAGE_TAG` | e.g. `ghcr.io/acme`, `v1.0.0` |
| `WEB_HOST`, `API_HOST`, `MEDIA_HOST`, `ADMIN_HOST`, `DOCS_HOST`, `STATUS_HOST` | your hostnames (`WEB_URL`, `API_URL`, `MEDIA_URL`, `CORS_ORIGINS` derive from them) |
| `SMTP_*`, `MAIL_FROM` | a real SMTP relay |
| `SSL_CERTIFICATE`, `SSL_CERTIFICATE_KEY` (+ optional per-host overrides) | certificate paths (§7) |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN` | token with *Zone → Cache Purge* (purges revoked media) |
| `BACKUP_TARGET` + `BACKUP_*` | off-host backup destination (see OPERATIONS.md) |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | first super admin (remove after seeding) |

Secrets are generated hex strings because they are embedded in `DATABASE_URL`/`REDIS_URL`. Generate
one manually with `openssl rand -hex 32`. `MASTER_KEY` must be exactly 64 hex characters and must
never change casually (it encrypts API secrets, webhook secrets and TOTP seeds).

Separate media origin: keep `MEDIA_HOST` on a different hostname from the dashboard and API (the
default) so user content never runs in the dashboard origin. For the strongest isolation, use a
different registrable domain (e.g. `media.example-cdn.com`), which also keeps cookies of the main
domain away from it.

## 6. DNS and Cloudflare

Create one record per host (in the zone of each host). Use **A/AAAA** to the server's public IPs, or a
**CNAME** to a hostname that already points at the server.

| Name | Type | Target | Proxy |
|---|---|---|---|
| `cloud` (WEB_HOST) | A / AAAA | server IPv4 / IPv6 | Proxied (orange) |
| `api.cloud` (API_HOST) | A / AAAA | server | Proxied |
| `admin.cloud`, `docs.cloud`, `status.cloud` | A / AAAA or CNAME → `cloud.example.com` | server | Proxied |
| `media` (MEDIA_HOST) | A / AAAA | server | Proxied |

Cloudflare settings:

* **SSL/TLS → Overview: Full (strict).** Never "Flexible" (it would send plain HTTP to the origin).
* **SSL/TLS → Edge Certificates:** Always Use HTTPS on; minimum TLS 1.2. Edge HSTS optional (Nginx
  already sends `Strict-Transport-Security`).
* **Optional hardening:** *SSL/TLS → Origin Server → Authenticated Origin Pulls* on, then set
  `CF_AUTHENTICATED_ORIGIN_PULLS=true` and download Cloudflare's origin-pull CA to `CF_ORIGIN_PULL_CA`
  so only Cloudflare can connect to the CloudMedia server blocks.
* **Caching — Cache Rules** (Rules → Cache Rules), in this order:
  1. *Media*: `http.host eq "media.example.com"` (plus custom media domains) → **Eligible for cache**
     ("Cache Everything"), Edge TTL **"Use cache-control header if present, bypass cache if not"**,
     Browser TTL "Respect origin". The delivery service sends `Cache-Control: public, max-age=…`
     (`immutable` for versioned URLs) for public assets and `private, no-store` for signed/private
     ones, so Cloudflare caches exactly what may be cached. Keep the query string in the cache key
     (signed URLs use `?exp=&sig=`).
  2. *API*: `http.host eq "api.cloud.example.com"` → **Bypass cache**.
  3. *Dashboard/admin/docs/status*: default behaviour (Cloudflare caches only static file
     extensions such as `/_next/static/*.js`, which are content-hashed). Do **not** apply "Cache
     Everything" to these hosts — HTML responses are user-specific.
* **Upload size:** Cloudflare rejects proxied request bodies above **100 MB** (Free/Pro; 200 MB
  Business, 500 MB Enterprise). Files larger than that must use **resumable upload sessions**
  (`POST /api/v1/upload/sessions`, parts ≤ 95 MB — the SDK's default part size must stay below this)
  — `NGINX_UPLOAD_PART_MAX_BODY=128m` covers the part size at the origin. Alternatively serve a
  dedicated upload hostname as *DNS only* with its own certificate.
* **Speed:** Brotli on; Rocket Loader **off** for the dashboard (it rewrites Next.js scripts).
* **Cache purge:** CloudMedia purges revoked/replaced media URLs through the API token configured in
  `CLOUDFLARE_API_TOKEN` (permission *Zone → Cache Purge → Purge*, scoped to the media zone).

Real client IPs: the Nginx snippet `cloudmedia-cloudflare-realip.conf` trusts `CF-Connecting-IP` only
from Cloudflare's published ranges (refresh with `scripts/update-cloudflare-ips.sh`), so rate limits
and audit logs see the visitor's address. Nginx then overwrites `X-Forwarded-For` with that address,
which is why `TRUST_PROXY=1` is correct.

## 7. TLS certificates

Because the hosts are proxied, Cloudflare terminates the public TLS connection; the origin needs a
certificate that Cloudflare trusts (Full strict). Two options:

**A. Cloudflare Origin CA certificate (simplest, 15-year validity).** SSL/TLS → Origin Server →
Create certificate, hostnames e.g. `cloud.example.com, *.cloud.example.com, media.example.com`
(add every host; `*.cloud.example.com` covers api/admin/docs/status). Save:

```bash
sudo install -d -m 0750 -o root -g root /etc/ssl/cloudmedia
sudo nano /etc/ssl/cloudmedia/origin.pem   # certificate
sudo nano /etc/ssl/cloudmedia/origin.key   # private key
sudo chmod 0640 /etc/ssl/cloudmedia/origin.key
```

Origin CA certificates are only trusted by Cloudflare — fine for proxied hosts, not for DNS-only ones.

**B. Let's Encrypt with DNS-01 via the Cloudflare plugin (recommended when you want publicly
trusted certificates; HTTP-01 is unreliable behind the proxy).**

```bash
sudo apt-get install -y certbot python3-certbot-dns-cloudflare
sudo install -d -m 0700 /root/.secrets
printf 'dns_cloudflare_api_token = %s\n' '<token with Zone:DNS:Edit on the zones>' | sudo tee /root/.secrets/cloudflare.ini
sudo chmod 0600 /root/.secrets/cloudflare.ini
sudo certbot certonly --dns-cloudflare --dns-cloudflare-credentials /root/.secrets/cloudflare.ini \
  --cert-name cloudmedia -d cloud.example.com -d '*.cloud.example.com' -d media.example.com
```

Then in `.env.prod`: `SSL_CERTIFICATE=/etc/letsencrypt/live/cloudmedia/fullchain.pem`,
`SSL_CERTIFICATE_KEY=/etc/letsencrypt/live/cloudmedia/privkey.pem`. Certbot's timer renews
automatically; add a deploy hook that reloads Nginx **after** testing it:
`/etc/letsencrypt/renewal-hooks/deploy/cloudmedia-nginx.sh` containing
`nginx -t && systemctl reload nginx`. Per-host certificates are possible with the
`<HOST>_SSL_CERTIFICATE` / `<HOST>_SSL_CERTIFICATE_KEY` variables.

Re-run `sudo /opt/cloudmedia/scripts/install.sh` (or `render-nginx.sh`) after changing paths.

## 8. Enable the Nginx sites

The sites are rendered from [`deploy/nginx/templates`](../deploy/nginx/templates) by
`scripts/render-nginx.sh` into `/opt/cloudmedia/nginx/sites/`:

| File | Server | Notes |
|---|---|---|
| `00-cloudmedia-http.conf` | — | http-level: JSON log format `cloudmedia_json`, rate-limit zones `cm_*`, upstreams `cloudmedia_*` |
| `cloudmedia-dashboard.conf` | `WEB_HOST` | → web; body ≤ `NGINX_WEB_MAX_BODY` |
| `cloudmedia-api.conf` | `API_HOST` | → api; small bodies except upload endpoints (streamed, `proxy_request_buffering off`); strict limit on credential endpoints; `/metrics` blocked |
| `cloudmedia-media.conf` | `MEDIA_HOST` (+ `MEDIA_EXTRA_SERVER_NAMES`) | → delivery replicas; GET/HEAD/OPTIONS only; unbuffered streaming, Range passthrough; dotfiles and `/metrics` blocked |
| `cloudmedia-admin.conf` | `ADMIN_HOST` | → web; optional IP allowlist (`ADMIN_ALLOW_CIDRS`) and Grafana location |
| `cloudmedia-docs.conf`, `cloudmedia-status.conf` | `DOCS_HOST`, `STATUS_HOST` | → web; status page is GET/HEAD only |

They contain **no `default_server`**, no changes to global settings, and every name is prefixed, so
the sites already on this Nginx keep their behaviour. Real-IP, gzip and security headers are set per
CloudMedia server block only. The rendering auto-detects IPv6 and the Nginx version: on ≥ 1.25.1 it
uses the per-server `http2 on;`; on older Nginx (Ubuntu 24.04 ships 1.24) it leaves origin HTTP/2
**off**, because `listen 443 ssl http2` there applies to the whole shared `:443` socket and would
switch the existing sites to HTTP/2 too (`NGINX_HTTP2_STYLE=listen` opts in if they already use it).
Browsers still get HTTP/2/3 from Cloudflare.

Enable them — review first, link, **test**, and only then reload:

```bash
less /opt/cloudmedia/nginx/sites/*.conf                    # review
sudo install -d -m 0755 -o root -g adm /var/log/nginx/cloudmedia
for f in /opt/cloudmedia/nginx/sites/*.conf; do
  sudo ln -s "$f" "/etc/nginx/sites-enabled/$(basename "$f")"
done
sudo nginx -t && sudo systemctl reload nginx
```

If `nginx -t` fails, remove only the links you created and do not reload:
`sudo rm /etc/nginx/sites-enabled/00-cloudmedia-http.conf /etc/nginx/sites-enabled/cloudmedia-*.conf`.
(If your Nginx includes only `conf.d/*.conf`, link the files there instead.)

Optional modules: Brotli (`NGINX_ENABLE_BROTLI=true`) needs
`apt install libnginx-mod-http-brotli-filter`; Cloudflare already compresses for browsers.

**Grafana through Nginx (optional).** Default access is an SSH tunnel (OPERATIONS.md). To expose it
at `https://ADMIN_HOST/grafana/` behind basic auth plus Grafana's own login:

```bash
sudo sh -c "printf 'monitor:%s\n' \"\$(openssl passwd -apr1)\" > /etc/nginx/cloudmedia-grafana.htpasswd"
sudo chmod 0640 /etc/nginx/cloudmedia-grafana.htpasswd && sudo chgrp www-data /etc/nginx/cloudmedia-grafana.htpasswd
# .env.prod: GRAFANA_NGINX_LOCATION=true, GRAFANA_ROOT_URL=https://admin.cloud.example.com/grafana/
#            (and preferably ADMIN_ALLOW_CIDRS=<your office/VPN ranges>)
sudo /opt/cloudmedia/scripts/render-nginx.sh && sudo nginx -t && sudo systemctl reload nginx
```

## 9. First start, migrations and seed

```bash
cd /opt/cloudmedia
alias cm='sudo docker compose --env-file /opt/cloudmedia/.env.prod -f /opt/cloudmedia/compose.prod.yaml'
sudo docker login ghcr.io                 # once, if the images are private (read:packages token)
cm pull
cm up -d --no-build                       # postgres, redis, seaweedfs, clamav, api, delivery, workers, web, monitoring
cm ps                                     # wait until everything is "healthy" (ClamAV needs ~5–15 min on first start)
```

* **Migrations** run automatically: the `api` container executes `npx prisma migrate deploy`
  (`RUN_MIGRATIONS=true`) before it starts; delivery and workers wait for the API to be healthy.
  Manual run: `cm run --rm --no-deps api migrate`.
* **Super admin**: set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (≥ 12 characters) in `.env.prod`,
  then `cm run --rm api seed` (runs `node dist/scripts/seed.js`). Remove both variables afterwards.
* Record the deployed tag for rollbacks: `grep ^IMAGE_TAG= .env.prod | cut -d= -f2 | sudo tee .last-good-tag`.
* Enable backups once `BACKUP_TARGET` is configured:
  `sudo systemctl enable --now cloudmedia-backup.timer cloudmedia-verify-backup.timer`.

## 10. Verification checklist

On the server (loopback, bypassing Nginx):

```bash
curl -fsS http://127.0.0.1:4000/api/v1/health | jq .          # {"status":"ok", checks: database/redis/storage/scanner up}
curl -fsS http://127.0.0.1:4100/healthz && curl -fsS http://127.0.0.1:4101/healthz
cm exec worker-general node -e "fetch('http://127.0.0.1:4200/healthz').then(r=>console.log(r.status))"
curl -sI http://127.0.0.1:3000/ | head -n1                     # 200 or 307 (redirect to sign-in)
ss -ltnp | grep -E ':(4000|410[01]|3000|3001|9090|9100)\b'     # all on 127.0.0.1 / docker0 only
```

Through Cloudflare:

```bash
curl -sI https://api.cloud.example.com/api/v1/health            # 200, strict-transport-security present
curl -s  https://api.cloud.example.com/metrics -o /dev/null -w '%{http_code}\n'   # 404 (internal only)
curl -sI https://cloud.example.com/ | head -n1                  # 200/307
curl -s  -X POST https://media.example.com/x -o /dev/null -w '%{http_code}\n'      # 405
```

Functional test (dashboard): sign in as the super admin → create an organization and a project →
create an API key → upload an image. Then, **without authentication**:

```bash
URL=https://media.example.com/<cloudName>/images/<publicId>.jpg
curl -sI "$URL"                                   # 200, Cache-Control public, ETag, Accept-Ranges: bytes
curl -sI "$URL" | grep -i cf-cache-status        # MISS first, HIT on the second request
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H 'Range: bytes=0-99' "$URL"   # 206 100
curl -sI "https://media.example.com/<cloudName>/w_300,f_webp/<publicId>.jpg"              # 200 image/webp
```

Also check: an infected test file (EICAR) is rejected/quarantined; Grafana shows data for every
target (*CloudMedia — Platform overview*); `cm logs -f api` has JSON lines with `requestId` equal to
the `request_id` in `/var/log/nginx/cloudmedia/api.access.log`.

## 11. Automated deployments (GitHub Actions)

* [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — every PR/push: `npm ci`, build,
  `prisma validate`, lint, typecheck, unit tests; integration tests against PostgreSQL (pgvector),
  Redis and SeaweedFS (same entrypoint as production); `pytest apps/ai/tests`; Playwright e2e
  (informational at first); compose/shellcheck/promtool/`nginx -t` validation; Docker builds.
* [`.github/workflows/release.yml`](../.github/workflows/release.yml) — on a `v*` tag: builds and
  pushes `ghcr.io/<owner>/cloudmedia-{server,web,ai}` tagged `vX.Y.Z` and `sha-<short>`, then SSHes
  to the server and runs `sudo /opt/cloudmedia/scripts/deploy.sh vX.Y.Z`: pull → datastores up →
  migrations with the new image → switch containers → health checks → on failure automatic
  rollback to `/opt/cloudmedia/.last-good-tag`. Re-deploy an existing tag with *Run workflow*.

Required secrets (preferably on a `production` environment with required reviewers):

| Secret | Purpose |
|---|---|
| `DEPLOY_HOST` | server hostname/IP |
| `DEPLOY_USER` | SSH user (below) |
| `DEPLOY_SSH_KEY` | its private ed25519 key |
| `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan -t ed25519 <host>` output (host key pinning) |
| `DEPLOY_PORT` | optional, SSH port |

`GITHUB_TOKEN` pushes the images. Server side, create a dedicated user that may only run the two
scripts as root (it is **not** added to the `docker` group):

```bash
sudo adduser --disabled-password --gecos '' cmdeploy
sudo install -d -m 700 -o cmdeploy -g cmdeploy /home/cmdeploy/.ssh
echo 'ssh-ed25519 AAAA... github-actions' | sudo tee /home/cmdeploy/.ssh/authorized_keys
sudo chown cmdeploy: /home/cmdeploy/.ssh/authorized_keys && sudo chmod 600 /home/cmdeploy/.ssh/authorized_keys
echo 'cmdeploy ALL=(root) NOPASSWD: /opt/cloudmedia/scripts/deploy.sh *, /opt/cloudmedia/scripts/rollback.sh *' \
  | sudo tee /etc/sudoers.d/cloudmedia-deploy && sudo chmod 440 /etc/sudoers.d/cloudmedia-deploy
sudo visudo -c
sudo docker login ghcr.io -u <github-user>     # read:packages token, stored for root
```

Set `REGISTRY=ghcr.io/<owner-lowercase>` in `.env.prod`.

## 12. Local development on Windows (VS Code)

1. Install **Docker Desktop** (WSL 2 backend), **Node.js 22.12+**, **Git**, **VS Code** (extensions:
   ESLint, Prettier, Prisma, Docker, Tailwind CSS IntelliSense, Playwright Test). Python 3.12 only
   for the optional AI service.
2. Clone and install dependencies (PowerShell or Git Bash):
   ```powershell
   git clone <repo> cloudmedia; cd cloudmedia
   npm ci
   npm run setup:env        # creates .env with random secrets (refuses to overwrite)
   npm run infra:up         # postgres, redis, seaweedfs, clamav, mailpit on 127.0.0.1 only
   npm run db:generate
   npm run db:migrate
   npm run build            # shared -> sdk -> server -> web (server dist is needed by `dev`)
   npm run db:seed          # optional: set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env first
   npm run dev              # api :4000, delivery :4100, worker, web :3000
   ```
   Keep `npm run dev:build -w @cloudmedia/server` running in a second terminal to recompile the
   server on save (the `dev:*` processes restart when `dist/` changes).
3. Dev URLs: dashboard http://localhost:3000, API http://localhost:4000/api/docs, media
   http://localhost:4100, mail UI http://127.0.0.1:58025. ClamAV needs a few minutes to download
   signatures on first start (`docker compose logs -f clamav`).
4. Full stack in containers (uses the same Dockerfiles as production):
   `docker compose --profile app up -d --build`; add `--profile docs` (Gotenberg) or `--profile ai`.
5. Line endings: shell scripts must keep LF endings (`git config core.autocrlf input` or a
   `.gitattributes` rule `*.sh text eol=lf`), otherwise containers fail with `/bin/sh^M`.
6. Testing the production stack locally: `CLOUDMEDIA_ENV_FILE=.env.prod.example docker compose
   --env-file deploy/.env.prod.example -f deploy/compose.prod.yaml config` validates it; running it on
   Docker Desktop needs the bind-mount directories and a reachable `NODE_EXPORTER_LISTEN`, so prefer
   the dev compose file on Windows.
