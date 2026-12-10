# CloudMedia — System Architecture

This document is the authoritative design for CloudMedia, a self-hosted media and digital-asset
management platform. Requirements live in [ORIGINAL_REQUIREMENTS.txt](ORIGINAL_REQUIREMENTS.txt);
implementation status lives in [CHECKLIST.md](CHECKLIST.md).

## 1. Design principles

1. **Modular monolith, microservice-ready.** One NestJS codebase (`apps/server`) with strict module
   boundaries, shipped as one image and run as independently deployable **processes**
   (`api`, `delivery`, `worker`). A module talks to another module only through its exported
   service, so a module can be extracted into its own process without rewriting callers.
2. **Storage by reference.** Large binaries never travel through gRPC, queues or the database.
   Services exchange `{bucket, key}` object references and stream directly from object storage.
3. **Private buckets, controlled delivery.** Object storage is never reachable from the Internet.
   All public bytes flow through the delivery service, which enforces access mode, revocation,
   quotas, CORS and safe content headers.
4. **Fail closed.** Unknown file types, unavailable malware scanner, exceeded quota, critical disk
   threshold, invalid signatures → request rejected.
5. **Real data only.** Every dashboard number is a database or Redis query; host metrics come from
   the OS / Prometheus.
6. **Configuration, not code, for domains and limits.** Every hostname, quota and limit comes from
   environment variables or the `SystemSetting` table.

## 2. Runtime topology

```
                        Cloudflare (DNS, TLS, CDN for media.example.com)
                                          │ HTTPS
                                  ┌───────▼────────┐
                                  │     Nginx      │  TLS termination, rate limits, body limits
                                  └─┬────┬────┬──┬─┘
       cloud./admin./docs./status.  │    │    │  │ media.example.com (+ project custom domains)
             ┌──────────────────────┘    │    │  └──────────────────────┐
     ┌───────▼───────┐        api.cloud. │    │                ┌────────▼────────┐
     │  web (Next.js)│        ┌──────────▼┐   │                │ delivery (Nest) │──gRPC──┐
     │ dashboard,    │──REST─▶│ api (Nest)│───┼──gRPC Render──▶│ public origin   │        │
     │ admin, docs,  │        │ gateway + │   │                │ transform engine│        │
     │ status        │        │ domain    │   │                └───┬───────┬─────┘        │
     └───────────────┘        │ modules   │   │                    │       │              │
                              └─┬──┬──┬───┘   │                    │       │              │
                     Prisma  ┌──┘  │  └───────┼─────BullMQ─────┐   │       │              │
                     ┌───────▼┐ ┌──▼────┐  ┌──▼─────────┐  ┌───▼───▼──┐ ┌──▼──────────┐   │
                     │Postgres│ │ Redis │  │ SeaweedFS  │  │  worker  │ │ ai (Python) │◀──┘
                     │+pgvector│ │       │  │ (S3 API)  │  │ (BullMQ) │─▶ FastAPI+gRPC│
                     └────────┘ └───────┘  └────────────┘  └─┬──┬──┬─┘ └─────────────┘
                                                             │  │  └──▶ gotenberg (LibreOffice, sandboxed)
                                                             │  └─────▶ clamd (ClamAV)
                                                             └────────▶ ffmpeg / poppler / ghostscript (child procs)
     Prometheus ◀── /metrics (api, delivery, worker), node-exporter, postgres/redis exporters ──▶ Grafana
```

| Process | Public? | Responsibility |
|---|---|---|
| `web` | via Nginx | Next.js dashboard, admin panel, developer docs, status page. Host-based routing maps `admin.*`, `docs.*`, `status.*` to their sections. |
| `api` | via Nginx | REST `/api/v1`, Swagger `/api/docs`, auth, RBAC, all management operations, uploads. |
| `delivery` | via Nginx/CDN | Public media origin: URL parsing, access checks, transformation, derivative cache, range/ETag, analytics events. Hosts internal gRPC `MediaProcessing` (RenderImage). |
| `worker` | no | BullMQ processors: scan, metadata, image/video/audio/document processing, HLS, webhooks, email, analytics rollup, lifecycle cleanup, backups, exports. Concurrency derived from detected CPU/RAM. |
| `ai` | no | Optional Python service (FastAPI health/admin + gRPC `AiService`). Self-hosted open-source models; CPU default, GPU optional. |
| `postgres` | no | System of record (pgvector for image embeddings). |
| `redis` | no | Queues, rate limits, caches, locks, live counters, log ring buffer. |
| `seaweedfs` | no | S3-compatible object storage on local disk (MinIO was archived upstream in Feb 2026; any S3-compatible store works — Garage, RustFS, Ceph RGW, AWS S3, R2). |
| `clamav` | no | Malware scanning (`INSTREAM`). |
| `gotenberg` | no | Optional sandboxed Office→PDF conversion. |

Only Nginx listens publicly. All other containers bind to the internal Docker network;
development ports bind to `127.0.0.1` only.

## 3. Service decomposition (NestJS modules)

Each requested "service" is a NestJS module in `apps/server/src/modules`:

| Requested service | Module | Runs in |
|---|---|---|
| API Gateway | `gateway` (guards, rate limit, request id, versioning, Swagger, error envelope) | api |
| Authentication | `auth` | api |
| User Management | `users` (profile, sessions, devices, login history, 2FA) | api |
| Organization | `organizations` (orgs, members, invitations) | api |
| Project Management | `projects` (projects, environments, settings, domains, members) | api |
| Asset Management | `assets`, `folders`, `uploads` | api |
| Storage | `storage` (S3/filesystem drivers, quotas, disk monitoring, lifecycle) | all |
| Image Processing | `media/image` (Sharp transform engine) | delivery, worker |
| Video Processing | `media/video` (FFmpeg/FFprobe, HLS) | worker |
| Document Management | `documents` (PDF ops, Office conversion, previews) | api, worker |
| API Credentials | `credentials` (API keys, signed uploads, upload presets) | api |
| Analytics | `analytics` (counters, rollups, reports, exports) | api, worker, delivery |
| Notification | `notifications` (in-app, email, webhooks) | api, worker |
| Background Workers | `worker/processors/*` | worker |
| Audit Logging | `audit` | all |
| Admin | `admin` (super-admin endpoints) | api |
| AI | `ai` (gRPC client, job orchestration) + `apps/ai` (Python) | api, worker |

## 4. Internal communication

| From → To | Mechanism | Why |
|---|---|---|
| web → api | REST (JSON, cookies for refresh token) | public contract |
| api → worker | BullMQ jobs | async, retries, back-pressure |
| api → delivery | gRPC `cloudmedia.media.v1.MediaProcessing/RenderImage` | synchronous studio render that must populate the same derivative cache the delivery origin uses |
| worker → ai | gRPC `cloudmedia.ai.v1.AiService` | typed cross-language contract, synchronous inference |
| delivery → analytics | Redis `INCRBY`/`HINCRBY` counters, flushed by worker every minute | hot path must not write to Postgres |
| any → cache invalidation | Redis pub/sub `cm:invalidate` | evict delivery in-process LRU |

Protobuf contracts: [`proto/`](../proto). gRPC ports are only exposed on the internal network.

## 5. Data model (summary)

Full schema: [`apps/server/prisma/schema.prisma`](../apps/server/prisma/schema.prisma).

```
User ─┬─< Session (refresh token family, device, ip)      Plan ─< Organization
      ├─< LoginEvent                                        Organization ─┬─< Membership >─ User
      ├─< RecoveryCode                                                    ├─< Invitation
      ├─< VerificationToken                                               └─< Project ─┬─< ProjectMember >─ User
      ├─< Notification                                     Project (env children via parentId)
      └─< AssetFavorite >─ Asset                                         ├─< ApiKey ─< ApiRequestLog
                                                                         ├─< UploadPreset
Asset ─┬─< AssetVersion                                                  ├─< NamedTransformation
       ├─< Derivative (transform cache, thumbnails, HLS)                 ├─< Webhook ─< WebhookDelivery
       ├─< ShareLink                                                     ├─< Folder (materialized path)
       ├─< ProcessingJob                                                 ├─< Asset
       └─  embedding vector(512) (pgvector, optional)                    ├─< UsageDaily / AssetStatDaily
                                                                         └─< UploadSession (multipart)
AuditLog, SystemSetting, Backup, ProcessingJob
```

Key decisions:

* **Environments.** A production project is the root; `development` and `staging` environments are
  child projects (`parentId`) with their own cloud name, keys, quotas and assets. Isolation stays a
  single `projectId` predicate everywhere.
* **Public identifiers.** `Project.cloudName` is globally unique and appears in delivery URLs.
  `Asset.publicId` is unique per project among non-deleted assets (partial unique index).
* **Counters.** `Project.storageUsedBytes` is maintained transactionally with atomic
  conditional updates (`… WHERE used + n <= quota`) so concurrent uploads cannot exceed quota.
* **Soft delete.** `deletedAt` = recycle bin; purge removes objects, versions and derivatives and
  releases quota. Lifecycle policy purges trash after `trashRetentionDays`.
* **Secrets.** Passwords: Argon2id. Refresh tokens, verification tokens, share tokens: SHA-256
  hashes. API secrets and webhook secrets: AES-256-GCM encrypted with `MASTER_KEY` (needed to verify
  HMAC signatures), plus last-4 for display. TOTP secrets: AES-256-GCM.

## 6. Authentication and authorization

* **Dashboard sessions.** Short-lived (15 min) HS256 access JWT held in memory by the web app;
  rotating opaque refresh token (30 days, sliding) in an `HttpOnly; Secure; SameSite=Strict`
  cookie scoped to `/api/v1/auth`. Refresh-token reuse revokes the whole session family.
  Refresh/logout require an allowed `Origin` (CSRF defense for the only cookie-authenticated routes).
* **2FA.** TOTP (RFC 6238, implemented in-house) + 10 single-use recovery codes. Login with 2FA
  returns a 5-minute MFA challenge token.
* **Brute force.** Per-IP and per-account Redis rate limiting; exponential account lock after
  repeated failures; login history records every attempt.
* **API keys.** `Authorization: Basic base64(api_key:api_secret)` or `Bearer api_key:api_secret`.
  Keys are bound to one project, carry scopes (`assets:read`, `assets:write`, `assets:delete`,
  `upload`, `transform`, `analytics:read`, `admin`), optional IP/CIDR allowlist, expiry, and a
  per-key rate limit. Rotation keeps the previous secret valid for a configurable grace period.
* **Signed uploads.** `POST /upload/presigned` (or client-side HMAC with the API secret) produces a
  short-lived token that constrains folder, public id, size and formats; browsers upload without
  ever seeing the API secret.
* **RBAC.** Platform role (`USER`, `SUPER_ADMIN`) + organization role (`OWNER`, `ADMIN`,
  `PROJECT_MANAGER`, `DEVELOPER`, `EDITOR`, `VIEWER`) + optional per-project override
  (`ProjectMember`). Permissions are defined in code (`packages/shared/src/permissions.ts`) and
  enforced by `ProjectAccessService.require(principal, projectId, permission)`. Every query that
  touches tenant data filters by a `projectId` obtained from that check — never from client input
  alone.

## 7. Upload pipeline

```
client ──multipart/chunk──▶ api
  1. authenticate (JWT | API key | signed upload token) + permission `upload`
  2. maintenance mode / critical disk threshold check (fail closed)
  3. stream to temp file with byte limit (min(project.maxFileSize, plan, global)), SHA-256 on the fly
  4. detect real type from magic bytes (file-type) + structural checks for text/JSON/CSV/SVG;
     reject if extension/type mismatch or not in project allowed formats
  5. image pixel-limit / decompression-bomb check (Sharp metadata, limitInputPixels)
  6. duplicate detection by (projectId, sha256) → policy: allow | reject | return existing
  7. atomic quota reservation on Project.storageUsedBytes
  8. upload object to S3 `originals/{projectId}/{assetId}/v1`
  9. create Asset(status=SCANNING) + ProcessingJob, enqueue `scan`
 10. wait up to UPLOAD_SYNC_WAIT_MS for scan → respond with asset (status READY + public URL)
worker:
  scan (clamd INSTREAM from S3) ─ infected → QUARANTINED (object deleted, quota released, audit + notification)
                                └ clean   → READY, enqueue `process` (metadata, thumbnails, eager
                                            transformations, video poster/HLS, PDF preview, AI if enabled)
                                            → webhooks `asset.uploaded` / `asset.processed`
```

Large files use **resumable multipart sessions** (`POST /upload/sessions`, `PUT /upload/sessions/:id/parts/:n`,
`GET /upload/sessions/:id`, `POST /upload/sessions/:id/complete`) mapped 1:1 onto S3 multipart
uploads; clients resume by querying which parts exist.

## 8. Delivery URL grammar

```
https://{MEDIA_HOST}/{cloudName}/{type?}/{signature?}/{transformations?}/{v<version>?}/{publicId}.{ext}

type            images | videos | audio | documents | files        (optional, validated if present)
transformations comma-separated params; chained with '/' ; named presets via t_<name>
publicId        may contain '/' (folders); extension may differ from original (implies f_<ext> for images)
signed access   ?exp=<unix>&sig=<hmac>   (SIGNED/PRIVATE assets, strict transformations)
share links     /s/{token}               (revocable, optional expiry/max downloads/password)
HLS             /{cloudName}/videos/{publicId}.m3u8 → master playlist; segments under /_hls/…
```

Examples: `/acme/images/product.webp`, `/acme/w_500,h_700,q_80,f_webp,c_fill/product.jpg`,
`/acme/videos/promotion.mp4`, `/acme/documents/catalog.pdf`, `/acme/audio/music.mp3`.

Custom domains: a verified `Project.customDomain` maps the host to the project, so the
`cloudName` segment is omitted (`https://img.customer.com/w_300/product.jpg`).

### Image transformation parameters

| Param | Meaning | Values |
|---|---|---|
| `w`, `h` | width/height | 1–8192 px, or 0–1 fraction |
| `c` | crop mode | `fill`, `fit`, `limit`, `pad`, `scale`, `crop`, `thumb` |
| `g` | gravity | `auto` (attention), `entropy`, `center`, `north`, `south`, `east`, `west`, `north_east`… |
| `ar` | aspect ratio | `16:9`, `1.5` |
| `q` | quality | 1–100, `auto` |
| `f` | format | `auto`, `webp`, `avif`, `jpg`, `png`, `gif`, `tiff` |
| `r` | radius | px or `max` |
| `a` | angle | degrees, `auto`, `hflip`, `vflip` |
| `e` | effect | `grayscale`, `sepia`, `blur:N`, `sharpen:N`, `brightness:N`, `contrast:N`, `saturation:N`, `negate`, `pixelate:N`, `trim` |
| `bg` | background | hex `rgb:ff0000`, `ffffff`, named |
| `wm` | watermark | public id of overlay asset (`wm_logo`), with `wmg_` gravity, `wmo_` opacity, `wms_` scale |
| `l` | image overlay | `l_<publicId>` + `lw_`, `lg_`, `lx_`, `ly_`, `lo_` |
| `tx` | text overlay | `tx_<urlencoded text>` + `txs_` size, `txc_` color, `txg_` gravity, `txf_` font |
| `dpr` | device pixel ratio | 1–4, `auto` |
| `t` | named transformation | `t_thumbnail` |
| `fl` | flags | `attachment`, `strip`, `progressive`, `lossless` |
| `bo` | border | `bo_4_rgb:000000` |

Grammar, validation, canonicalisation (sorted keys → stable cache key) and URL building live in
`packages/shared/src/transformations.ts`, shared by delivery, API, web studio and the JS SDK.

### Delivery protections

* Max output 8192×8192, max input pixels 100 MP (configurable), Sharp `timeout`, per-process
  concurrency semaphore sized from CPU count, queue-wait timeout → `503 Retry-After`.
* Single-flight per derivative (in-process promise map + Redis `SET NX` lock across instances).
* Per-IP token buckets: generous for cached hits, strict for uncached transformations.
* Strict transformations mode per project: only named transformations or signed URLs may create
  new derivatives.
* Headers: `ETag`, `Last-Modified`, `Cache-Control` (public TTL configurable, `immutable` for
  versioned URLs, `private, no-store` for signed/private), `Accept-Ranges`, `Content-Range`,
  `Vary: Accept` (for `f_auto`), `X-Content-Type-Options: nosniff`, CSP `sandbox` for SVG/PDF/text,
  `Content-Disposition` attachment for archives, Office files and any active content.
* Revocation: unpublish/delete/replace → derivative purge, Redis invalidation, and (if configured)
  Cloudflare purge-by-URL API.

## 9. Background jobs (BullMQ queues)

| Queue | Jobs | Default concurrency |
|---|---|---|
| `scan` | ClamAV scan | `cpus` |
| `image` | metadata, thumbnails, eager transforms, HEIC/BMP normalisation, blurhash | `max(1, cpus-1)` |
| `video` | probe, poster, thumbnails, transcode, HLS ladder, trim/crop/watermark, audio extract | `max(1, floor(cpus/4))` |
| `audio` | convert, compress, waveform | `max(1, floor(cpus/2))` |
| `document` | PDF metadata/thumbnail/pages/compress, Office→PDF | `max(1, floor(cpus/4))` |
| `ai` | tagging, OCR, captions, background removal, moderation, embeddings | `1` |
| `webhook` | signed delivery with exponential backoff | `10` |
| `email` | SMTP delivery | `5` |
| `maintenance` | analytics rollup (1 min), temp/trash/derivative cleanup, storage alerts, backup schedule | `1` |
| `export` | bulk ZIP, CSV/XLSX/PDF reports | `2` |

Every job has a `ProcessingJob` row (status, progress, result, error) exposed via
`GET /api/v1/jobs/:id`. Retries: exponential backoff, 3 attempts by default, failed jobs kept for
admin retry. Child processes (ffmpeg, pdftoppm, gs) run with timeouts, `nice`, bounded threads and
are killed on job cancellation.

## 10. Storage layout

```
s3://{BUCKET}/
  originals/{projectId}/{assetId}/v{n}              original bytes (immutable per version)
  derived/{projectId}/{assetId}/{sha1(transform)}.{ext}
  hls/{projectId}/{assetId}/{profile}/…             HLS ladders
  previews/{projectId}/{assetId}/…                  poster, thumbnails, PDF pages, Office→PDF
  exports/{projectId}/{jobId}.{zip|csv|xlsx|pdf}    expiring downloads
```

Capacity allocation (configurable, validated against detected disk size at startup):
originals 300 GB · derived 100 GB (LRU eviction above cap) · database/apps 30 GB ·
cache/temp/logs 20 GB · reserved free 50 GB. Uploads are refused when free space falls below the
reserved threshold; warning/critical alerts notify super admins.

## 11. Observability

* Structured JSON logs (pino) with `requestId` propagated from Nginx `X-Request-Id`.
* Prometheus metrics on each process (`/metrics`, internal only): HTTP latency histograms,
  queue depth, job durations, transform cache hit ratio, bytes delivered.
* Grafana dashboards provisioned from `deploy/grafana`.
* Warn/error logs mirrored into a capped Redis stream for the admin "System logs" view.

## 12. Security controls (mapping)

| Threat | Control |
|---|---|
| SQLi | Prisma parameterised queries; raw SQL only via tagged templates |
| XSS | React escaping, strict CSP on web, media served from a separate origin with `nosniff` + `sandbox` |
| CSRF | Bearer tokens for API; cookie routes require allowed `Origin` + `SameSite=Strict` |
| SSRF | No server-side fetch of user URLs except webhooks → DNS-resolved IP checked against private ranges, no redirects |
| Path traversal | Object keys are server-generated UUID paths; public ids validated by strict grammar |
| Enumeration | UUIDs + per-project public ids; delivery returns identical 404 for missing/private/revoked |
| Malware | ClamAV, fail closed |
| Decompression bombs | Pixel limits, frame limits, archive entries never extracted server-side, ffprobe stream limits |
| Resource exhaustion | Size limits at Nginx and app, semaphores, timeouts, rate limits, quotas, disk guard |
| Secret exposure | Secrets never logged, shown once, encrypted at rest; `.env` never committed |
| Tenant isolation | Central access service; e2e tests assert cross-project 404s |
