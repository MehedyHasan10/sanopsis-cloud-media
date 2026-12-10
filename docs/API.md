# CloudMedia REST API contract (v1)

Base URL: `${API_URL}/api/v1` (e.g. `https://api.cloud.example.com/api/v1`).
Interactive documentation with schemas and examples: `${API_URL}/api/docs`
(OpenAPI JSON: `${API_URL}/api/docs/openapi.json`). Response types are defined in
[`packages/shared/src/api-types.ts`](../packages/shared/src/api-types.ts).

## Conventions

* **Authentication**
  * Project API credentials (server-to-server): `Authorization: Basic base64(api_key:api_secret)`
    or `Authorization: Bearer api_key:api_secret`. The project is implied by the key.
  * Dashboard sessions: `Authorization: Bearer <accessToken>` (15-minute JWT) plus an HttpOnly
    refresh cookie rotated by `POST /auth/refresh`. Project-scoped calls pass `projectId`
    (query/body) or `X-Project-Id`.
  * Browser uploads: `X-Upload-Token: <token>` from `POST /upload/presigned`, or Cloudinary-style
    signed form fields `api_key`, `timestamp`, `signature`
    (`signature = hex(HMAC_SHA256(api_secret, "k1=v1&k2=v2…"))` over all form fields except
    `file`, `api_key`, `signature`, sorted by key).
* **Errors**: `{ statusCode, error, message, requestId, details? }`.
* **Pagination**: `page` (1-based), `pageSize` (≤ 200) → `{ items, total, page, pageSize, totalPages }`.
* **Dates** ISO-8601 UTC; **sizes** in bytes.
* **Rate limits**: per API key (default 1200/min, configurable per key), per IP for auth endpoints.
  `429` includes `details.retryAfterSeconds`.

## Endpoints

### Authentication `/auth` (public)
| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/auth/register` | `{ email, password, name? }` | `{ user, requiresEmailVerification }` (+ tokens when verification is off) |
| POST | `/auth/login` | `{ email, password }` | `AuthTokens` or `{ mfaRequired: true, mfaToken }` |
| POST | `/auth/2fa/verify` | `{ mfaToken, code? , recoveryCode? }` | `AuthTokens` |
| POST | `/auth/refresh` | cookie | `AuthTokens` |
| POST | `/auth/logout` | cookie | 204 |
| POST | `/auth/verify-email` | `{ token }` | `UserDto` |
| POST | `/auth/verify-email/resend` | `{ email }` | 202 |
| POST | `/auth/forgot-password` | `{ email }` | 202 |
| POST | `/auth/reset-password` | `{ token, password }` | `{ reset: true }` |

### Account `/account` (dashboard session)
`GET /account`, `PATCH /account {name, avatarUrl}`, `POST /account/password {currentPassword, newPassword}`,
`POST /account/email {email, password}`, `POST /account/email/confirm {token}`,
`GET /account/sessions`, `DELETE /account/sessions/:id`, `DELETE /account/sessions` (all others),
`GET /account/devices`, `DELETE /account/devices/:deviceId`, `GET /account/login-history`,
`GET /account/2fa`, `POST /account/2fa/setup`, `POST /account/2fa/enable {code}`,
`POST /account/2fa/disable {password, code}`, `POST /account/2fa/recovery-codes {password, code}`.

### Organizations `/organizations` (dashboard session)
`GET /organizations`, `POST /organizations {name, slug?}`, `GET|PATCH|DELETE /organizations/:id`,
`GET /organizations/:id/members`, `PATCH /organizations/:id/members/:memberId {role}`,
`DELETE /organizations/:id/members/:memberId`, `GET|POST /organizations/:id/invitations {email, role}`,
`DELETE /organizations/:id/invitations/:invitationId`,
`POST /invitations/preview {token}` (public), `POST /invitations/accept {token}`.

### Projects `/projects`
`GET /projects?organizationId=`, `POST /projects {organizationId, name, slug?, cloudName?, environments?[], …settings}`,
`GET|PATCH|DELETE /projects/:id`, `POST /projects/:id/environments {environment}`,
`POST /projects/:id/rotate-signing-key`, `PUT /projects/:id/domain {domain|null}`,
`POST /projects/:id/domain/verify`, `GET /projects/:id/members`,
`PUT /projects/:id/members/:userId {role}`, `DELETE /projects/:id/members/:userId`.

### API keys `/keys` (dashboard session)
`GET /keys?projectId=`, `POST /keys {projectId, name, scopes?, allowedIps?, rateLimitPerMinute?, expiresAt?}` → includes `apiSecret` once,
`PATCH /keys/:id`, `POST /keys/:id/rotate {graceHours?}` → new `apiSecret`, `DELETE /keys/:id`,
`GET /keys/logs?projectId=&apiKeyId=&status=success|error`.

### Uploads `/upload`
| Method | Path | Notes |
|---|---|---|
| POST | `/upload` | `multipart/form-data`: `file` + optional `projectId`, `folder` (path), `publicId`, `access` (`PUBLIC`/`SIGNED`/`PRIVATE`), `tags` (comma list), `title`, `description`, `altText`, `uploadPreset`, `overwrite`, `useFilename`, `uniqueFilename`, `eager` (`;`-separated transformations), `wait` (default `true`). → `201 AssetDto` (READY) or `202 AssetDto` (still scanning). Duplicate policy `REUSE` returns the existing asset with `200`. |
| POST | `/upload/bulk` | Same fields, many `files` parts (≤ 50). → `{ results: [{ filename, asset? , error? }] }` |
| POST | `/upload/presigned` | `{ projectId?, folder?, publicId?, access?, tags?, maxBytes?, allowedFormats?, uploadPreset?, expiresIn? }` → `{ token, expiresAt, uploadUrl, header }` |
| POST | `/upload/sessions` | Resumable multipart: `{ projectId?, filename, size, partSize?, …same options }` → `UploadSessionDto` |
| GET | `/upload/sessions/:id` | `UploadSessionDto` with `uploadedParts` (resume point) |
| PUT | `/upload/sessions/:id/parts/:partNumber` | raw bytes (`application/octet-stream`), optional `X-Part-Sha256` → `{ partNumber, etag, size }` |
| POST | `/upload/sessions/:id/complete` | → `AssetDto` |
| DELETE | `/upload/sessions/:id` | abort, releases reserved quota |

### Assets `/assets`
| Method | Path | Notes |
|---|---|---|
| GET | `/assets` | filters: `projectId, q, category (IMAGE/VIDEO/AUDIO/DOCUMENT/ARCHIVE), folderId, folder (path), recursive, tags (comma), access, status, favorite, trash, format, from, to, sort (createdAt/filename/size/updatedAt), order (asc/desc), page, pageSize` → `Paginated<AssetDto>` |
| GET | `/assets/:id` | `AssetDto` |
| PATCH | `/assets/:id` | `{ filename?, publicId?, folderId?, tags?, title?, description?, altText?, access? }` (rename / move / re-id) |
| DELETE | `/assets/:id` | recycle bin; `?permanent=true` purges (from trash) |
| POST | `/assets/:id/restore` | from recycle bin |
| POST | `/assets/:id/publish` / `/unpublish` | access `PUBLIC` ↔ `PRIVATE`; unpublish purges CDN/cache |
| POST | `/assets/:id/share` | `{ expiresIn?, maxDownloads?, password?, allowDownload? }` → `ShareLinkDto` (revocable link) |
| GET | `/assets/:id/shares`, DELETE `/shares/:shareId` | list / revoke share links |
| POST | `/assets/:id/signed-url` | `{ expiresIn?, transformation? }` → `{ url, expiresAt }` |
| POST | `/assets/:id/transform` | `{ transformation }` → `{ url, size, width, height, format, cached }` (renders and caches the derivative) |
| GET | `/assets/:id/versions` | `AssetVersionDto[]` |
| POST | `/assets/:id/versions/:version/restore` | makes an old version current (as a new version) |
| PUT | `/assets/:id/file` | multipart `file` (+`comment`): replace content, keeps public URL, creates version |
| POST | `/assets/:id/copy` | `{ folderId?, publicId? }` → new `AssetDto` |
| POST / DELETE | `/assets/:id/favorite` | toggle favorite for the current user |
| GET | `/assets/:id/download` | original bytes as attachment |
| GET | `/assets/:id/qr?format=png\|svg&size=` | QR code of the public (or signed) URL |
| GET | `/assets/:id/embed` | `{ url, html, markdown, srcset }` |
| GET | `/assets/:id/similar` | visually similar assets (AI embeddings) |
| POST | `/assets/:id/ai` | `{ operations: ['tag','caption','ocr','moderate','embed','remove_background','quality','detect'] }` → `JobDto` |
| POST | `/assets/:id/video` | `{ operation: 'transcode'\|'hls'\|'thumbnails'\|'extract_audio', …options }` → `JobDto` |
| POST | `/assets/:id/audio` | `{ format, bitrate? }` → `JobDto` |
| POST | `/assets/:id/document` | `{ operation: 'compress'\|'pages'\|'convert', …options }` → `JobDto` |
| GET | `/assets/:id/derivatives` | generated derivatives (thumbnails, posters, HLS, pages…) |
| GET | `/assets/duplicates?projectId=` | groups of assets sharing a SHA-256 |
| POST | `/assets/bulk` | `{ action: delete\|restore\|purge\|move\|copy\|publish\|unpublish\|tag\|untag\|favorite\|unfavorite, ids[], folderId?, tags? }` → `{ succeeded[], failed[] }` |
| POST | `/assets/bulk/download` | `{ ids[] }` → `application/zip` stream |
| GET | `/tags?projectId=` | `[{ tag, count }]` |

### Folders `/folders`
`GET /folders?projectId=&parentId=` (`parentId=root` for top level, omit for all),
`POST /folders {projectId?, name, parentId?}` or `{projectId?, path}` (creates intermediate folders),
`PATCH /folders/:id {name?, parentId?}` (rename / move, updates descendant paths and public ids),
`DELETE /folders/:id` (moves contained assets to the recycle bin).

### Presets & named transformations
`GET|POST /upload-presets`, `GET|PATCH|DELETE /upload-presets/:id`;
`GET|POST /transformations`, `GET|PATCH|DELETE /transformations/:id` (`{ name, transformation, description? }`).

### Webhooks `/webhooks`
`GET|POST /webhooks {projectId?, url, events[], name?}` (returns `secret` once), `PATCH|DELETE /webhooks/:id`,
`POST /webhooks/:id/test`, `POST /webhooks/:id/rotate-secret`, `GET /webhooks/:id/deliveries`.
Deliveries are `POST` JSON `{ id, event, createdAt, projectId, data }` signed with
`X-CloudMedia-Signature: t=<unix>,v1=<hex HMAC_SHA256(secret, "<t>.<body>")>`.

### Jobs `/jobs`
`GET /jobs?projectId=&status=&type=`, `GET /jobs/:id` → `JobDto`, `POST /jobs/:id/retry`, `POST /jobs/:id/cancel`.

### Usage & analytics
`GET /usage?projectId=` → storage/bandwidth/quota/category totals,
`GET /analytics/timeseries?projectId|organizationId&from&to&interval=day|week|month|year`,
`GET /analytics/top-assets`, `GET /analytics/top-projects`, `GET /analytics/formats`,
`GET /analytics/export?format=csv|xlsx|pdf&…` (file download),
`GET /dashboard/overview?organizationId&projectId&from&to`.

### Notifications, audit, search
`GET /notifications`, `POST /notifications/read {ids?|all}`, `GET /audit-logs?organizationId|projectId&category&action`,
`GET /search?q=` (projects, folders, assets across accessible projects).

### System
`GET /health` (public), `GET /system/status` (public component status),
`GET /system/metrics` (host CPU/RAM/disk/network, signed-in users).

### Super admin `/admin` (platform role SUPER_ADMIN)
Users (`GET /admin/users`, `PATCH /admin/users/:id {platformRole?, suspended?, reason?}`, `POST /admin/users/:id/reset-2fa`, `DELETE /admin/users/:id`),
organizations and projects (list, suspend, quotas, plan), assets (global list), plans CRUD,
settings (`GET|PUT /admin/settings/:key` for maintenance, features, registration, formats, defaults, email, storage, backup; `POST /admin/settings/email/test`),
queues (`GET /admin/queues`, `GET /admin/queues/:name/jobs?state=failed`, `POST /admin/queues/:name/jobs/:id/retry`, `DELETE …`, `POST /admin/queues/:name/pause|resume`),
workers (`GET /admin/workers`), logs (`GET /admin/logs/system|security|audit`), backups (`GET|POST /admin/backups`, `POST /admin/backups/:id/verify|restore`), storage (`GET /admin/storage`).

## Delivery origin (`MEDIA_URL`, no authentication)

```
GET|HEAD {MEDIA_URL}/{cloudName}/{type?}/{transformation?}/{v<version>?}/{publicId}.{ext}
          type = images | videos | audio | documents | files
GET       {MEDIA_URL}/s/{shareToken}[/download]
GET       {MEDIA_URL}/{cloudName}/videos/{publicId}.m3u8          HLS master playlist
```
Signed delivery: append `?exp=<unix>&sig=<base64url HMAC>`; with API credentials also `&key=<api_key>`,
where `sig = base64url(HMAC_SHA256(api_secret, "<api_key>\n<path>\n<exp>"))` and `<path>` is the URL path.
Supports `Range`, `If-None-Match`, `If-Modified-Since`, `?dl=1` (attachment). See
[ARCHITECTURE.md §8](ARCHITECTURE.md) for the transformation grammar.
