# CloudMedia — Operations runbook

For installation see [DEPLOYMENT.md](DEPLOYMENT.md). Commands assume:

```bash
cd /opt/cloudmedia
alias cm='sudo docker compose --env-file /opt/cloudmedia/.env.prod -f /opt/cloudmedia/compose.prod.yaml'
```

Contents: [Daily checks](#1-daily-checks) · [Backups & restore](#2-backups-and-restore) ·
[Logs](#3-logs) · [Monitoring & alerts](#4-monitoring-and-alerts) · [Scaling](#5-scaling) ·
[Upgrades](#6-upgrades) · [Rollback](#7-rollback) · [Disaster recovery](#8-disaster-recovery) ·
[Rotating secrets](#9-rotating-secrets) · [Maintenance mode](#10-maintenance-mode) ·
[Storage](#11-storage-thresholds-and-cleanup) · [Troubleshooting](#12-troubleshooting)

---

## 1. Daily checks

```bash
cm ps                                                   # every service "healthy"
curl -fsS http://127.0.0.1:4000/api/v1/health           # status ok, all checks up
df -h /srv/cloudmedia                                   # disk
systemctl list-timers 'cloudmedia-*'                    # last/next backup and verification
```

Grafana dashboards *CloudMedia — Platform overview* and *CloudMedia — Host & datastores* show the
same at a glance; Prometheus alerts (§4) cover the rest.

## 2. Backups and restore

Two independent mechanisms exist; use at least one, ideally both:

| | In-app backups | Scripted backups (`scripts/backup.sh`) |
|---|---|---|
| Trigger | Admin → Backups (scheduler in the `maintenance` queue) | `cloudmedia-backup.timer` (daily 02:30 UTC) |
| Database | `pg_dump` from worker-general → `${DATA_ROOT}/backups/app` | `pg_dump -Fc` from the postgres container |
| Assets | `BACKUP_S3_*` destination | rclone mirror of the bucket to `BACKUP_TARGET` |
| Verify | Admin → Backups → Verify | `cloudmedia-verify-backup.timer` (weekly) |

### What the script produces

`$BACKUP_ROOT/scripted/<YYYYMMDDTHHMMSSZ>/` (mode 700):
`cloudmedia.dump[.age|.gpg]` (custom format, compressed), `globals.sql[.age|.gpg]` (roles, no
passwords), `manifest.json` (image tag, applied migrations, exact row counts per table),
`SHA256SUMS`. With `BACKUP_TARGET` set it also:

* copies that directory to `<dest>/db/<timestamp>/`;
* mirrors the S3 bucket to `<dest>/assets/current/` (`rclone sync`); objects that were changed or
  deleted since the previous run are moved to `<dest>/assets/archive/<timestamp>/` and kept
  `BACKUP_ASSET_ARCHIVE_DAYS` days — so an accidental purge is recoverable;
* prunes local and remote database backups older than `BACKUP_RETENTION_DAYS`.

Destinations (`BACKUP_TARGET`), all through the `rclone` container of the `tools` profile:

| Value | Configuration |
|---|---|
| `s3` | `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_S3_REGION`, `BACKUP_S3_PROVIDER` (AWS, Cloudflare R2 → `Cloudflare`, Wasabi, Backblaze B2 S3 → `Other`, …). Use a bucket at **another provider**, with versioning/object lock if available. |
| `sftp` | `BACKUP_SFTP_HOST`, `BACKUP_SFTP_PORT`, `BACKUP_SFTP_USER`, `BACKUP_SFTP_PATH`; private key in `/opt/cloudmedia/rclone/sftp_key`, host key in `/opt/cloudmedia/rclone/known_hosts` (`ssh-keyscan host > …`). Restrict the remote user to SFTP (`ForceCommand internal-sftp`, chroot). |
| `local` | `BACKUP_LOCAL_TARGET_DIR` — a **different disk** or NFS mount (a directory on the same disk is not a backup). |
| `rclone` | any rclone remote defined in `/opt/cloudmedia/rclone/rclone.conf` (`BACKUP_RCLONE_REMOTE=name:path`), e.g. a `crypt` remote wrapping S3 to encrypt the asset mirror too. |

Encryption: set `BACKUP_AGE_RECIPIENT=age1…` (`apt install age`; generate with `age-keygen -o
cloudmedia-backup.key` **on another machine** and keep the identity file offline) or
`BACKUP_GPG_RECIPIENT`. The database files are then stored encrypted; the asset mirror is encrypted
only with an rclone `crypt` remote. Without the identity file the backups are unusable — store it
in your password manager / vault.

Run and inspect:

```bash
sudo /opt/cloudmedia/scripts/backup.sh --dry-run      # prints every step
sudo systemctl start cloudmedia-backup.service        # same as the timer
journalctl -u cloudmedia-backup.service -n 100
sudo /opt/cloudmedia/scripts/verify-backup.sh latest  # restore test in a throwaway container
```

`verify-backup.sh` checks the checksums, restores the dump into a PostgreSQL container without
network, then verifies extensions (`vector`, `pg_trgm`), that all migrations are applied and none
failed, row counts against `manifest.json` (±1 % / 100 rows), orphaned assets and the presence of a
super admin. Both scripts write textfile metrics (`cloudmedia_backup_*`) used by the `BackupStale`,
`BackupFailed` and `BackupVerificationStale` alerts.

### Restore

```bash
# Inspect what would happen (checksums are verified, nothing changes):
sudo /opt/cloudmedia/scripts/restore.sh --backup latest --dry-run
# Database only (default) from a local backup:
sudo /opt/cloudmedia/scripts/restore.sh --backup 20261209T023012Z
# Database + objects; encrypted dump:
sudo /opt/cloudmedia/scripts/restore.sh --backup 20261209T023012Z --db --assets --identity ~/cloudmedia-backup.key
```

The script asks you to type `restore <timestamp>`. It stops the application containers, restores
into a **new** database, swaps names (the current database is kept as
`cloudmedia_pre_restore_<timestamp>`), optionally copies the objects back (`--assets-mode copy`
never deletes; `sync` makes the bucket identical to the backup), restarts and waits for health.
After checking the platform, drop the old database:
`cm exec postgres dropdb -U cloudmedia cloudmedia_pre_restore_<timestamp>`.

Redis is not backed up by design (queues, caches, rate limits); after a restore, jobs that were
queued at the time of the failure must be retried from Admin → Queues.

Test restores regularly (the weekly verification timer) and do a full restore drill on a spare
machine at least quarterly (§8).

## 3. Logs

| Source | Location | Rotation |
|---|---|---|
| Containers (JSON lines, pino, `requestId`) | `cm logs -f api` / `delivery` / `worker-media` / `worker-general` / `web`; files under `/var/lib/docker/containers/<id>/<id>-json.log` | Docker `json-file`: `LOG_MAX_SIZE` × `LOG_MAX_FILE` (default 20 MB × 5, compressed) per container |
| Nginx (CloudMedia hosts) | `/var/log/nginx/cloudmedia/{web,api,media,admin,docs,status}.{access,error}.log` (JSON format `cloudmedia_json` with `request_id`, `cf_ray`, upstream timing) | `/etc/logrotate.d/cloudmedia-nginx`: daily, 30 days, compressed, `USR1` to Nginx |
| Backups / verification | `journalctl -u cloudmedia-backup.service`, `-u cloudmedia-verify-backup.service` | journald |
| Application warn/error mirror | Admin → System logs (capped Redis stream) | capped |
| Audit / security logs | database (`AuditLog`, `LoginEvent`), Admin → Logs | lifecycle policy |

Correlate a request end to end: take `request_id` from the Nginx log (also returned to clients as
`X-Request-Id`) and `cm logs api | grep <request_id>`. If you change `NGINX_LOG_DIR`, update the path
in `/etc/logrotate.d/cloudmedia-nginx`.

## 4. Monitoring and alerts

* **Prometheus** (`127.0.0.1:9090`) scrapes `/metrics` of api (4000), every delivery replica (4100)
  and both workers (4200) over the internal network, plus node-exporter (host), postgres-exporter and
  redis-exporter (BullMQ queue sizes via `redis_key_size{key="cm:<queue>:<state>"}`). Retention:
  `PROMETHEUS_RETENTION_TIME` / `PROMETHEUS_RETENTION_SIZE`.
* **Grafana** (`127.0.0.1:3001/grafana/`, user `admin`, password `GRAFANA_ADMIN_PASSWORD`). Access
  through an SSH tunnel:
  `ssh -L 3001:127.0.0.1:3001 user@server` → http://localhost:3001/grafana/ (or the optional
  basic-auth location on the admin host, DEPLOYMENT.md §8). Dashboards are provisioned read-only
  from `/opt/cloudmedia/grafana/dashboards`; copy one ("Save as") to customise it.
* **Alerts** ([`deploy/prometheus/alerts.yml`](../deploy/prometheus/alerts.yml)): target down /
  service absent, PostgreSQL/Redis down, 5xx rate (API > 5 %, media > 2 %), p95 latency > 1 s,
  slow transformations, event-loop lag, disk > 80 % / > 90 % / full within 24 h, queue backlog,
  stalled queue, failed-job spikes, host memory/CPU, OOM kills, process memory, PostgreSQL
  connections, Redis memory (critical: `noeviction`), backup stale/failed/unverified.
  View firing alerts at Prometheus → Alerts or in Grafana (Alerting → Alert rules, data-source
  managed). **Notifications** need Alertmanager: edit `/opt/cloudmedia/alertmanager/alertmanager.yml`
  (email or webhook receiver), add `alerting` to `COMPOSE_PROFILES`, `cm up -d alertmanager`.
* **Status page** (`STATUS_HOST`) shows component health from `GET /api/v1/system/status`.

node-exporter runs in the host network namespace but listens only on the docker0 address
(`NODE_EXPORTER_LISTEN`, set by `install.sh`). If the `node` target is down and UFW is active, allow
the container bridges to reach it (review before applying):
`sudo ufw allow in on docker0 from 172.16.0.0/12 to <docker0-ip> port 9100 proto tcp` — and the same
for the stack's bridge interface (`ip -br addr | grep br-`). If the server already runs its own
node_exporter on 9100, remove ours (`cm stop node-exporter`) and point the `node` job in
`prometheus/prometheus.yml` at the existing one.

## 5. Scaling

Measure first (Grafana: CPU per process, queue depth, transformation latency). Then:

| Symptom | Action |
|---|---|
| Media latency/transform p95 high, delivery CPU saturated | `DELIVERY_REPLICAS=3`, `DELIVERY_HOST_PORT_RANGE=4100-4102`, re-render Nginx (`scripts/render-nginx.sh`, `nginx -t`, reload), `cm up -d delivery` |
| `video`/`document` backlog | raise `WORKER_MEDIA_CPUS` / `WORKER_MEDIA_MEM_LIMIT` (concurrency follows the cgroup limits), or run a second container: `cm up -d --scale worker-media=2 --no-recreate` |
| Image/scan/webhook backlog | raise `WORKER_GENERAL_CPUS`, or move queues between workers with `WORKER_MEDIA_QUEUES` / `WORKER_GENERAL_QUEUES` |
| PostgreSQL CPU/IO bound | `POSTGRES_CPUS`, `PG_SHARED_BUFFERS` (≈ 25 % of `POSTGRES_MEM_LIMIT`), `PG_EFFECTIVE_CACHE_SIZE`, `PG_WORK_MEM`; check slow queries in `cm logs postgres` (`log_min_duration_statement`) and `pg_stat_statements` (`CREATE EXTENSION pg_stat_statements;` once) |
| Redis memory alert | raise `REDIS_MAXMEMORY` and `REDIS_MEM_LIMIT` together; check failed-job retention |
| Host is the limit | move PostgreSQL/SeaweedFS to dedicated hosts (any S3-compatible store works: set `S3_ENDPOINT`), keep the same images |

Apply changes with `cm up -d` (only changed services are recreated). Always keep the sum of memory
limits below physical RAM minus what the other applications on the server need.

## 6. Upgrades

**Application** (normal path): push a tag `vX.Y.Z` → the release workflow builds, pushes and runs
`deploy.sh`. Manual equivalent on the server:

```bash
sudo /opt/cloudmedia/scripts/backup.sh --no-assets     # quick pre-upgrade DB backup
sudo /opt/cloudmedia/scripts/deploy.sh v1.5.0
```

`deploy.sh` pulls, applies migrations with the new image in a one-off container **before**
switching (a failed migration leaves the old version running), switches containers, waits for
health and records the tag in `.last-good-tag`; if health fails it rolls back automatically.
Migration policy: migrations must be backward compatible with the previous release
(expand → deploy → contract in a later release), because rollbacks do not revert the schema.

**Deployment files** (compose, Nginx templates, scripts): update the repository checkout, then
`sudo bash deploy/scripts/install.sh` (keeps `.env.prod`, warns about new variables), review
`git diff` of the rendered Nginx sites, `sudo nginx -t && sudo systemctl reload nginx`, `cm up -d`.

**Infrastructure images** (PostgreSQL, Redis, SeaweedFS, ClamAV, monitoring): Dependabot opens PRs
for the pinned tags. Patch/minor: `cm pull <svc> && cm up -d <svc>`. **PostgreSQL major upgrades**
(17 → 18) need a dump/restore: backup → stop apps → start a new PG 18 container on a new data dir
→ `pg_restore` → switch `POSTGRES_IMAGE` and the data path → start → verify; keep the old data dir
until verified. Update `PG_CLIENT_MAJOR` in the server image at the same time.

**Ubuntu**: `apt upgrade` as usual; reboots are safe (`restart: unless-stopped`; datastores start
first by health dependencies on `cm up`, and the apps retry their connections after a reboot).

## 7. Rollback

```bash
cat /opt/cloudmedia/.last-good-tag                   # last healthy tag
sudo /opt/cloudmedia/scripts/rollback.sh             # back to it
sudo /opt/cloudmedia/scripts/rollback.sh v1.4.2      # or an explicit tag
```

Rollback switches the application images only (api/delivery/workers/web/ai) and starts the API with
`RUN_MIGRATIONS=false`. If the failed release contained a destructive migration, restore the
pre-upgrade database backup instead (§2 Restore). Nginx changes are rolled back by removing the new
links (or restoring the previous rendered files) and `nginx -t && systemctl reload nginx`.

## 8. Disaster recovery

Targets with daily scripted backups: **RPO ≤ 24 h** (database and objects; shorten with more
frequent timers), **RTO ≈ 1–4 h** depending on asset volume and bandwidth.

1. Provision Ubuntu 24.04 with Docker (DEPLOYMENT.md §2), clone the repository, run
   `sudo bash deploy/scripts/install.sh`.
2. Restore `/opt/cloudmedia/.env.prod` from your secret store — **the same `MASTER_KEY`,
   `JWT_SECRET` and S3 keys** (otherwise encrypted API/webhook secrets and 2FA seeds are lost).
3. Restore the rclone credentials (`/opt/cloudmedia/rclone/`) and the age identity if encrypted.
4. Start datastores: `cm up -d postgres redis seaweedfs clamav`.
5. `sudo /opt/cloudmedia/scripts/restore.sh --from-remote --backup latest --db --assets --assets-mode sync --identity <key>`
6. `cm up -d --no-build`, enable the Nginx sites (DEPLOYMENT.md §8), switch DNS in Cloudflare to the
   new IP (proxied records switch within seconds), run the verification checklist.
7. Purge the Cloudflare cache for the media host if objects changed.

Keep a copy of `.env.prod`, the age identity and this runbook outside the server.

## 9. Rotating secrets

Edit `/opt/cloudmedia/.env.prod`, then recreate the affected services. Plan a short maintenance
window for datastore credentials.

| Secret | Procedure |
|---|---|
| `JWT_SECRET` | change, `cm up -d api delivery worker-media worker-general` — all dashboard sessions must sign in again (refresh tokens are opaque and stay valid). |
| `POSTGRES_PASSWORD` | `cm exec postgres psql -U cloudmedia -d cloudmedia -c "ALTER USER cloudmedia PASSWORD '<new>'"` → update `.env.prod` → `cm up -d` (recreates every service that uses it). The data directory keeps the new password; `POSTGRES_PASSWORD` only matters at first init. |
| `REDIS_PASSWORD` | update `.env.prod` → `cm up -d` (Redis and all clients restart together; queued jobs persist in the AOF). |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | update `.env.prod` → `cm up -d` (SeaweedFS re-reads its identity at start, then the apps). |
| `GRAFANA_ADMIN_PASSWORD` | only applied when Grafana's database is created: change it in Grafana (profile → password) or `cm exec grafana grafana cli admin reset-admin-password <new>`, then update `.env.prod`. |
| `MASTER_KEY` | **never just replace it**: it decrypts stored API secrets, webhook secrets and TOTP seeds. Rotation requires an application-level re-encryption job (decrypt with the old key, encrypt with the new one) — until that exists, keep it stable and protect it. |
| API keys / webhook secrets | per project in the dashboard (rotation keeps the previous secret valid for a grace period). |
| `CLOUDFLARE_API_TOKEN`, SMTP, backup credentials | replace in `.env.prod`, `cm up -d`; revoke the old token at the provider. |
| TLS certificates | replace the files, `sudo nginx -t && sudo systemctl reload nginx`. |

After any rotation run the verification checklist (DEPLOYMENT.md §10).

## 10. Maintenance mode

Use maintenance mode for migrations that need a quiet database, restores, or storage work:
Admin → Settings → Maintenance (stored in `SystemSetting`; API `PUT /api/v1/admin/settings/maintenance`
with `{ "enabled": true, "message": "…" }`). While enabled, the API rejects writes and uploads for
non-admins, the dashboard shows the message, and media delivery keeps serving already published
assets. `GET /api/v1/health` reports `maintenance`. Disable it the same way.

For a full outage of the application (e.g. host maintenance) stop only CloudMedia:
`cm stop api delivery worker-media worker-general web`; Nginx then answers 502 for the CloudMedia
hosts and Cloudflare keeps serving cached media. Restart with `cm up -d --no-build`.

## 11. Storage thresholds and cleanup

Capacity is governed by `STORAGE_ORIGINALS_CAP_GB`, `STORAGE_DERIVED_CAP_GB`, `STORAGE_TEMP_CAP_GB`,
`STORAGE_RESERVED_FREE_GB`, `DISK_WARNING_PERCENT` (80) and `DISK_CRITICAL_PERCENT` (90). The app
measures the filesystem of `/storage-monitor` (the SeaweedFS data directory mounted read-only):
at the warning level super admins are notified; at the critical level or below the reserved free
space **uploads are refused** (fail closed) while delivery continues. Prometheus alerts fire at the
same thresholds for every host filesystem.

When space runs low, in order:

1. **Derived cache** (re-creatable): reduce `STORAGE_DERIVED_CAP_GB` or purge derivatives in Admin →
   Storage; the maintenance queue evicts least-recently-used derivatives above the cap.
2. **Recycle bin**: purge trash or lower the projects' trash retention (lifecycle policy).
3. **Temporary files**: `/srv/cloudmedia/tmp/*` is cleaned by the maintenance job; stale files
   older than a day can be removed safely when the workers are idle:
   `sudo find /srv/cloudmedia/tmp -type f -mtime +1 -delete`.
4. **Local backups**: lower `BACKUP_RETENTION_DAYS` (off-host copies are unaffected).
5. **Docker**: `sudo docker image prune -a --filter until=720h` (removes unused old images only),
   `sudo docker builder prune` if images were built here.
6. **Prometheus**: lower `PROMETHEUS_RETENTION_SIZE`.
7. **SeaweedFS garbage**: deleted objects free space when volumes are vacuumed (automatic above 30 %
   garbage). Force it: `cm exec seaweedfs sh -c 'echo "volume.vacuum -garbageThreshold=0.1" | weed shell -master=localhost:9333'`
   (needs free space of one volume, `SEAWEED_VOLUME_SIZE_LIMIT_MB`).
8. **Grow the disk**: resize the volume, `growpart` + `resize2fs`, then raise the caps.

Never delete files inside `/srv/cloudmedia/seaweedfs` or `/srv/cloudmedia/postgres` by hand.

## 12. Troubleshooting

| Problem | Check |
|---|---|
| A container is `unhealthy` | `docker inspect --format '{{json .State.Health}}' <container> \| jq`, `cm logs --tail 200 <svc>` |
| API 503 on `/api/v1/health` | the `checks` object names the failing dependency (database, redis, storage) |
| Uploads rejected with 507/disk errors | §11 thresholds; `df -h /srv/cloudmedia` |
| Uploads > 100 MB fail with 413 from Cloudflare | use resumable sessions (DEPLOYMENT.md §6) |
| ClamAV unhealthy after start | first signature download takes 5–15 min; `cm logs clamav` |
| 502 from Nginx | `cm ps`; host ports in `.env.prod` match the rendered upstreams (`grep server /opt/cloudmedia/nginx/sites/00-cloudmedia-http.conf`) |
| Wrong client IPs in logs | Cloudflare ranges outdated → `scripts/update-cloudflare-ips.sh`, `nginx -t`, reload |
| Prometheus target `node` down | §4 (UFW / docker0 address) |
| `permission denied` on data dirs | re-run `install.sh` (fixes top-level ownership) |
