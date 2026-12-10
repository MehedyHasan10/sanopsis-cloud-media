# Implementation checklist

Status of every requirement in [ORIGINAL_REQUIREMENTS.txt](ORIGINAL_REQUIREMENTS.txt) as of
2026-12-10.

| Mark | Meaning |
|---|---|
| ✅ | Implemented **and verified** by an automated test against real services. |
| 🟡 | Implemented, but only partly verified (the note says what was not run). |
| ⬜ | Not implemented. |

## Verification evidence

| Suite | Result | Runs against |
|---|---|---|
| `packages/shared` unit (node:test) | 15/15 pass | — |
| `apps/server` unit (node:test) | 38/38 pass | real Sharp, Argon2, crypto, worker threads |
| `apps/server/test/e2e/smoke.mjs` | 16/16 steps | Postgres, Redis, SeaweedFS, ClamAV, Mailpit |
| `apps/server/test/e2e/platform.mjs` | 17/17 steps | same, plus a local webhook receiver |
| `apps/server/test/e2e/security.mjs` | 9/9 steps | same |
| `apps/server/test/e2e/media.mjs` | 9/9 steps | delivery + worker running **from the server Docker image** (FFmpeg 5.1, Poppler 22.12, Ghostscript) |
| `packages/sdk-js` tests | 41/41 pass | local HTTP test server |
| `sdks/python` unittest | 36/36 pass | local HTTP test server |
| `apps/ai` pytest | 122 pass, 1 skipped | without ML models (see AI) |
| `apps/web` typecheck, ESLint, `next build` | pass (49 routes) | — |
| `apps/web` Playwright | 12/12 desktop (Edge) and 12/12 mobile (Pixel 7 emulation); see §22 | live stack: `next start` standalone build, API, delivery, workers, Mailpit |
| `sdks/php` PHPUnit | 173 tests, 858 assertions | PHP 8.5.13 in Docker (`composer:2`) |
| `sdks/dart` `dart analyze` + `dart test` | no issues; 170/170 pass | Dart 3.14.3 in Docker (`dart:stable`) |
| Deploy tooling | compose config, shellcheck, `nginx -t` on 1.30/1.24 with 21 HTTP checks, backup → verify → restore 33/33 | containers |
| Server Docker image | builds; delivery and worker containers healthy | Docker Desktop |

## 1–3 Infrastructure, stack, architecture

- ✅ Self-hosted, with no paid media services. SeaweedFS replaces MinIO, which was archived upstream in Feb 2026; the S3 API means any S3 store works.
- ✅ Stack: NestJS 11, Prisma 7, PostgreSQL 17 + pgvector, Redis 8, BullMQ 5, Sharp/libvips, FFmpeg, ClamAV, Next.js 16, Tailwind 4, shadcn-style components, TanStack Query, Recharts, Lucide.
- ✅ Modular, microservice-ready design: one codebase, three independently deployable processes (api, delivery, worker), plus the Python AI service.
- ✅ gRPC is used where it helps:
  - api → delivery `MediaProcessing.RenderImage`, verified by the Studio/transform e2e test;
  - worker → ai `AiService`, verified only against a stub-less real server process with no models.
- ✅ BullMQ handles async work, retries, scheduled jobs (job schedulers) and cancellation.
- ✅ Resources are detected (CPU/RAM, cgroup-aware), and worker and render concurrency are derived from them; verified in a container on 8 CPUs / 5.7 GiB.

## 4 Authentication & users

All ✅ (e2e):
- Registration and email verification through real SMTP.
- Login, logout, JWT access tokens and rotating refresh tokens, with reuse detection that revokes the session.
- Forgot/reset password (single-use, revokes sessions) and lockout after repeated failures.
- TOTP 2FA (RFC test vectors) with single-use recovery codes.
- Session and device lists with revocation, and login history.
- Admin suspension (kills sessions).
- Profile management (dashboard).
- RBAC with 7 roles (Super Admin plus 6 organization roles) and per-project overrides on restricted projects.

## 5 Dashboard

- ✅ `GET /dashboard/overview` computes every statistic from Postgres and Redis (e2e).
- 🟡 Host CPU/RAM/disk/network come from `systeminformation`, which runs in a worker thread with one probe of each kind at a time, so slow or `execSync`-based probes can't stall the API.
  - Verified on Windows: API health latency stayed under 600 ms with 12 concurrent metrics requests.
  - Not run on Ubuntu, where the probes read `/proc`.
- ✅ Dashboard UI: Playwright checks that the overview shows the test user's own numbers (1 image, its stored bytes, 1 successful upload).

## 6 Organizations & projects

- ✅ Multiple organizations, invitations, member roles, projects with unique id, slug and cloud name, API keys and secrets, storage/bandwidth quotas, max file size, allowed formats, team members, and development/staging/production environments (e2e).
- 🟡 Custom domains: TXT verification and delivery routing by host are implemented, but not tested against real DNS.

## 7 Media library

- ✅ API, all e2e:
  - multi-file and bulk upload;
  - resumable multipart upload with out-of-order parts and a resume query;
  - folders: create, rename and move (public ids follow), delete to trash;
  - rename, move, copy;
  - duplicate detection (SHA-256);
  - bulk actions and bulk ZIP download;
  - search and filters, tags, favorites;
  - versions: replace keeps the URL, restore;
  - recycle bin, restore, permanent delete with quota release;
  - pagination with page size.
- 🟡 UI (grid/list, previews, players, PDF viewer, folder upload, progress): see §22. Not every widget is covered by a browser test.

## 8 Formats

- ✅ Content-based detection, with a category-mismatch check against the extension, for:
  - images: PNG, JPG, WebP, AVIF, TIFF, BMP (decoder), SVG (structural validation);
  - video and audio: MP4, MP3;
  - documents: PDF, TXT, JSON, CSV.
- 🟡 Implemented but without a dedicated fixture: GIF, HEIC (WASM decoder fallback), MOV/AVI/MKV/WebM/MPEG, DOC/DOCX/XLS/XLSX/PPT/PPTX, WAV/AAC/FLAC/OGG/M4A, ZIP/RAR/TAR/GZIP/7Z. These rely on `file-type` signatures.

## 9 Public delivery

- ✅ Permanent public URLs without authentication.
- ✅ Range requests, ETag/304, Cache-Control (immutable for versioned URLs).
- ✅ Signed URLs (path-bound, expiring, key-rotation revocable), revocable share links with download limits and passwords.
- ✅ Unpublish revokes access immediately at the origin.
- ✅ Per-project CORS, CSP sandbox for active content, identical 404s (no enumeration), 405 for writes.
- ✅ Embed code generator and QR codes.
- 🟡 Cloudflare purge-by-URL is implemented but untested (needs a zone/token). CDN copies of transformation variants that were never purged expire through Cache-Control, so keep the public TTL modest if instant revocation matters.

## 10 Image transformations

- ✅ All parameters: w, h, c (fill, fit, limit, pad, scale, crop, thumb), g (auto, entropy, compass), ar, q (auto), f (auto via Accept negotiation), r (incl. max), a/flip, e (grayscale, sepia, blur, sharpen, brightness, contrast, saturation, hue, negate, pixelate, trim), bg, bo, wm, l (overlays), tx (text), dpr, t (named), chained steps.
- ✅ Derivative cache with in-process and Redis single-flight, pixel limits, timeouts, render semaphore with 503 back-pressure, per-IP limit on uncached renders, and strict mode.
- ✅ Originals are never overwritten.

## 11 Transformation Studio

- ✅ Backend render through gRPC, the same cache, and saving a preset (named transformation).
- 🟡 Studio UI: see §22.

## 12 Video & audio (verified in the Docker image)

- ✅ ffprobe metadata; frame thumbnails and posters through URLs.
- ✅ HLS adaptive ladder (360p/480p/720p, capped at the source height, max set by `HLS_MAX_HEIGHT`).
- ✅ WebM/MP4 transcode by URL (202 while processing); trim/resize/fps/bitrate through the API.
- ✅ Audio extraction (URL and job), MP3→OGG conversion, thumbnails job.
- 🟡 Video watermark and crop: the code paths exist but are not tested. 4K HLS is enabled by setting `HLS_MAX_HEIGHT=2160`, which is not tested.

## 13 Documents

- ✅ PDF page count, title, thumbnail, page-to-image through URL (pixel-verified), pages job, Ghostscript compression, public and signed URLs, share links with expiry, downloads, integrity (SHA-256), malware scanning.
- 🟡 Office→PDF preview and conversion use Gotenberg (sandboxed LibreOffice, compose profile `docs`). Not run.

## 14 AI (optional)

- 🟡 The service is written: CLIP tagging and embeddings, BLIP captions/alt text, RapidOCR, Faster R-CNN detection, NSFW moderation, rembg background removal, quality metrics, smart crop, pHash.
  - Its gRPC/HTTP server and the non-ML operations are tested (122 tests).
  - **No model inference has been executed** (models were not downloaded), and the AI image has not been built.
- 🟡 Worker integration (AI job → asset tags, alt text, OCR, moderation, pgvector embedding) is written but not run against the live AI service.
- ✅ Similar-image search falls back to a perceptual hash (dHash), which the image worker computes.

## 15 Developer API management

- ✅ Keys with scopes, IP allowlists, per-key rate limits (429 + Retry-After), expiry, rotation with a grace period, and revocation.
- ✅ Request logs, upload presets (signed and unsigned), signed uploads (HMAC), upload tokens.
- ✅ Webhooks: HMAC-signed, SSRF-guarded, delivery log, test send, secret rotation, auto-disable.
- ✅ Swagger docs at `/api/docs`.
- 🟡 API testing console and docs UI: see §22.

## 16 REST endpoints

- ✅ Every endpoint listed in the requirements exists and is exercised by the e2e suites, plus about 120 more (see docs/API.md).

## 17 SDKs

- ✅ JavaScript/TypeScript/Node (41 tests), React and Next.js helpers (typecheck and SSR tests), Python (36 tests).
- 🟡 Django storage backend: tested against a stand-in, not real Django.
- ✅ PHP SDK: 173 PHPUnit tests (PHP 8.5.13), including the shared cross-language vectors.
- ✅ Dart SDK: 170 tests and a clean `dart analyze` (Dart 3.14.3), including the shared vectors.
- 🟡 The Flutter package (`sdks/flutter`) and the PHP/Flutter example apps have not been run against a live server.

## 18 Storage management

- ✅ Disk monitoring and the capacity guard: uploads were blocked with 507 when free space fell below the reserve, observed for real on this machine.
- ✅ Atomic project quotas, duplicate detection, recycle-bin lifecycle, temp/derivative cleanup with LRU eviction above the derived-cache allocation, alerts (in-app and email).
- 🟡 In-app backups (pg_dump + incremental asset mirror to local disk or external S3), verification and restore are implemented, but have not been run from the worker. The equivalent shell scripts in `deploy/scripts` were tested end to end (33/33).
- 🟡 The filesystem storage driver (instead of S3) is not exercised by tests.

## 19 Analytics

- ✅ Daily/weekly/monthly/yearly time series, storage growth, bandwidth, API usage, top assets and projects, transformations, cache hit ratio, failed requests, downloads, processing time, format distribution.
- ✅ CSV, Excel (XLSX) and PDF exports (e2e checks the file signatures).

## 20 Super admin

- ✅ Users, organizations, projects, assets, suspension, quotas, plans (billing-ready), settings (maintenance, features, registration, formats, defaults/limits, email, storage allocation, backup cron), queues, failed jobs, workers, system/security/audit logs, storage report (e2e).
- ✅ Admin UI: Playwright covers the user list with server-side search, the queues page, and the denial of non-admins.

## 21 Security

All ✅ (unit and e2e):
- Argon2id passwords, JWT, RBAC, tenant isolation, hashed and encrypted secrets.
- Signed URLs; rate limiting at the API, per key and at the delivery origin.
- Validation with whitelisting and size limits, parameterized SQL.
- XSS: React escaping plus CSP; media served from a separate origin with a sandbox.
- CSRF: refresh/logout require an Origin check and SameSite=Strict cookies.
- SSRF guard on webhooks, path-traversal guards, magic-byte validation, ClamAV fail-closed.
- Brute-force lockout, request IDs, audit logs, decompression-bomb and pixel limits, timeouts, semaphores.
- Internal ports are not exposed (compose/nginx).

## 22 UI/UX

- ✅ All sidebar sections, the admin panel, auth pages, the public status and docs pages, light/dark/system themes, the command palette, notifications and responsive layouts are implemented (`next build`, 49 routes).
- ✅ Browser tests (`apps/web/e2e/dashboard.spec.ts`) run against the production build at desktop width and in Pixel 7 emulation:
  - the public home page: live status pill, the URL demo produces a parser-valid delivery URL, sign-up link;
  - the public status page (live component health), the auth redirect, and the public docs;
  - registration → verification link from the real inbox (Mailpit) → sign in;
  - create a project → upload through the file chooser → the upload panel reaches "upload complete" → open the asset detail page;
  - create an API key: the secret is shown once, "Done" stays disabled until "I have stored this securely" is ticked, and the secret is absent after a reload;
  - overview statistics, the admin users search and queues, the admin panel denied to regular users;
  - the mobile navigation drawer with no horizontal overflow at 390 px.
- 🟡 These flows are not driven in a browser (their APIs are e2e-tested): Transformation Studio, video/HLS player, analytics charts and exports, webhooks UI, 2FA enrolment UI, dark-mode visuals.

## 23–24 Domains & DevOps

- ✅ Domains are configuration only: host-based routing for the admin, docs and status hosts.
- ✅ Nginx templates (validated), Cloudflare/SSL docs, production compose with resource limits and health checks, Dockerfiles, GitHub Actions CI/release with rollback, Prometheus alerts, Grafana dashboards, logrotate, systemd timers, install/deploy/rollback scripts.
- 🟡 Not run:
  - the GitHub workflows;
  - the full production stack (`deploy/compose.prod.yaml`);
  - the web image build (the server image does build and run);
  - the installer on real Ubuntu.

## 25 Testing

- ✅ Unit, integration, API, auth/authorization, upload, unauthenticated public URL, transformation, video, document, cross-project isolation, quota, and regression suites (the e2e suites caught and fixed 8 real bugs during development).
- ✅ Browser suite (Playwright). It and the investigations around it found and fixed 4 more bugs:
  - Admin search, filters and paging changed the URL but never refetched. `history.replaceState` carried Next's internal state, so the router ignored it.
  - Host-metric probes blocked the API event loop for seconds on Windows. They now run in a worker thread with single-flight.
  - Processing jobs created after a virus scan inherited the scan job's tracking id, so their rows stayed `QUEUED` forever. The hourly cleanup now also reconciles tracking rows against BullMQ.
  - A job scheduler from an older release kept firing with no handler. Unknown schedulers are now removed when the worker starts.
  - A signed-out visit cleared the whole query cache when the session restore failed, which cancelled public queries in flight (status pill, registration setting). The cache is now cleared only when a real session ends.
- 🟡 k6 load scripts are in `tests/load` but have not been run here (a laptop gives unrepresentative numbers).
- 🟡 Concurrency tests cover single-flight renders and atomic quotas; there is no dedicated concurrent-upload stress test beyond k6.

## Known limitations

1. A trashed asset's public id stays reserved until it is purged or restored, so that restores can detect conflicts.
2. Changing a `t_` named transformation does not purge derivatives already cached under the old definition until they expire through LRU or retention. Re-save under a new name to bust caches immediately.
3. Signed form-field uploads (`api_key`, `timestamp`, `signature`) apply to single-request uploads. Resumable sessions from browsers must use upload tokens.
4. On Windows hosts, `systeminformation` probes take seconds (network stats take 17–35 s). They run in a worker thread, and the dashboard waits up to 3 s for them before reusing the last value. Right after startup, before the first probe finishes, CPU and network can show 0.
