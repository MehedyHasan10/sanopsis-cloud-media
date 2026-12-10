# CloudMedia

A self-hosted platform for storing, transforming and delivering media, similar to Cloudinary. It
covers uploads, permanent public URLs, on-the-fly image transformations, video/HLS, document
hosting, project-scoped API credentials, analytics, and a super-admin panel. It runs on one Ubuntu
server with Docker. No third-party media service is required.

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, processes, data model, URL grammar, security controls |
| [docs/API.md](docs/API.md) | REST contract (interactive docs at `/api/docs`) |
| [docs/CHECKLIST.md](docs/CHECKLIST.md) | Implementation status per requirement, with what was verified and how |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Ubuntu 24.04 + Nginx + Cloudflare deployment, Windows development |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Backups, restore, monitoring, scaling, upgrades, rollback |
| [docs/SDKS.md](docs/SDKS.md) | JavaScript/TypeScript, React, Next.js, Python/Django, PHP, Dart/Flutter |
| [docs/AI.md](docs/AI.md) | Optional AI service (tagging, captions, OCR, moderation, background removal) |

## Repository layout

```
apps/server     NestJS: api (REST), delivery (public media origin + gRPC), worker (BullMQ)
apps/web        Next.js dashboard, super-admin panel, developer docs, status page
apps/ai         Python FastAPI + gRPC AI service (optional)
packages/shared Contracts shared by server, web and SDKs (transformations, formats, RBAC, DTOs)
packages/sdk-js JavaScript/TypeScript SDK (+ React and Next.js helpers)
sdks/           Python (+ Django), PHP, Dart, Flutter SDKs and shared test vectors
examples/       Integration examples (Node, Next.js, React, Python, Django, PHP, Flutter)
proto/          gRPC contracts (media processing, AI)
deploy/         Production compose, Nginx templates, scripts, Prometheus/Grafana, systemd
tests/load      k6 load tests
```

## Local development (Windows or Linux)

Prerequisites: Node.js 22.12+, Docker Desktop (Windows) or Docker Engine (Linux), Git.

```sh
npm install                 # installs every workspace
npm run setup:env           # writes .env with random secrets (development values)
npm run infra:up            # Postgres+pgvector, Redis, SeaweedFS (S3), ClamAV, Mailpit
npm run build:packages
npm run db:generate && npm run db:migrate
SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='a-long-passphrase' npm run db:seed
npm run dev                 # api :4000, delivery :4100, worker :4200, web :3000
```

- The dashboard is at http://localhost:3000, the API docs at http://localhost:4000/api/docs, and media at http://localhost:4100.
- Mailpit (http://127.0.0.1:58025) catches outgoing email, including verification and reset links.
- Video, audio and PDF processing need FFmpeg, Poppler and Ghostscript. They are bundled in the server Docker image. To use them without installing anything on Windows, run the worker and delivery processes from the image (`docker compose --profile app up -d --build`).
- ClamAV loads its signatures on first start (a few minutes). Uploads stay in `SCANNING` until it is ready. This is fail-closed by design.

## Tests

| Command | Scope |
|---|---|
| `npm test -w @cloudmedia/shared` | Transformation grammar, URL parsing, public ids, formats, permissions |
| `npm test -w @cloudmedia/server` | Unit tests: crypto, TOTP (RFC vectors), passwords, SSRF/IP guards, image engine, content inspection, signing |
| `npm test -w @cloudmedia/sdk` | JS SDK, including cross-language test vectors |
| `python -m unittest discover -s sdks/python/tests` | Python SDK |
| `cd apps/ai && python -m pytest` | AI service (without model downloads) |
| `cd sdks/php && composer install && vendor/bin/phpunit` | PHP SDK (or in `composer:2` via Docker) |
| `cd sdks/dart && dart pub get && dart analyze && dart test` | Dart SDK (or in `dart:stable` via Docker) |
| `node apps/server/test/e2e/{smoke,platform,security}.mjs` | API end-to-end against a running stack |
| `TEST_FIXTURES=… node apps/server/test/e2e/media.mjs` | Video/audio/PDF processing (server image) |
| `npm run test:e2e -w @cloudmedia/web` | Browser tests (Playwright) |
| `k6 run tests/load/delivery.js` | Load tests (see tests/load/README.md) |

Server tests use the Node.js test runner rather than Jest. A key dependency (`file-type`) is ESM-only, which Jest's CommonJS loader cannot `require`; Node 22 loads it natively, so the tests run with production module semantics.

## Deploying

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). In short:

1. Run `deploy/scripts/install.sh` on the server. It never modifies existing Nginx sites or applications.
2. Fill in `.env.prod`.
3. Render the Nginx sites, review them, and enable them only after `nginx -t` passes.
4. Run `docker compose -f deploy/compose.prod.yaml up -d`.

## Security notes

- Report suspected vulnerabilities privately to the maintainers.
- Never commit `.env` files.
- API secrets are shown once. Keep them server-side; browsers use short-lived upload tokens.
- Media is served from a separate origin with `nosniff`, plus a CSP sandbox for active content.
