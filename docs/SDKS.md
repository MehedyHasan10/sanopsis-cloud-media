# CloudMedia SDKs

Official client libraries and integration examples. Every SDK implements the same contract
([API.md](API.md), [ARCHITECTURE.md §8](ARCHITECTURE.md)) and is tested against the shared vectors in
[`sdks/test-vectors.json`](../sdks/test-vectors.json) (generated from `@cloudmedia/shared`, the code the
server itself uses), so the same inputs produce byte-identical transformation strings, delivery URLs and
signatures in every language.

| SDK | Location | Package | Runtime deps | Tests |
|---|---|---|---|---|
| JavaScript / TypeScript (Node, browsers, React, Next.js) | [`packages/sdk-js`](../packages/sdk-js) | `@cloudmedia/sdk` | none | `npm test -w @cloudmedia/sdk` |
| Python (+ Django) | [`sdks/python`](../sdks/python) | `cloudmedia` | none (`Django` optional) | `python -m unittest discover -s sdks/python/tests` |
| PHP 8.1+ | [`sdks/php`](../sdks/php) | `cloudmedia/cloudmedia-php` | ext-curl, ext-json, ext-hash | `cd sdks/php && composer install && vendor/bin/phpunit` |
| Dart | [`sdks/dart`](../sdks/dart) | `cloudmedia` | `http`, `crypto` | `cd sdks/dart && dart pub get && dart test` |
| Flutter widgets | [`sdks/flutter`](../sdks/flutter) | `cloudmedia_flutter` | `cloudmedia` | `cd sdks/flutter && flutter test` |

Examples: [`examples/node`](../examples/node), [`examples/nextjs`](../examples/nextjs),
[`examples/react`](../examples/react), [`examples/python`](../examples/python),
[`examples/django`](../examples/django), [`examples/php`](../examples/php),
[`examples/flutter`](../examples/flutter).

## Common configuration

| Setting | Env var | Notes |
|---|---|---|
| API URL | `CLOUDMEDIA_API_URL` | e.g. `https://api.cloud.example.com` (`/api/v1` is appended when missing) |
| Media URL | `CLOUDMEDIA_MEDIA_URL` | delivery origin, e.g. `https://media.example.com` |
| Cloud name | `CLOUDMEDIA_CLOUD_NAME` | first path segment of delivery URLs; omit for a verified custom domain |
| API key | `CLOUDMEDIA_API_KEY` | |
| API secret | `CLOUDMEDIA_API_SECRET` | **server-side only** |
| Timeout / retries | — | default 60 s per attempt, 2 retries on 429 / 5xx / network errors honouring `Retry-After` (or `details.retryAfterSeconds`); waits longer than 60 s are not retried |

All SDKs authenticate API calls with HTTP Basic `api_key:api_secret` and expose typed errors carrying
`statusCode`, `message`, `requestId` (envelope or `X-Request-Id`) and `details`.

### Never ship the API secret to clients

Browsers, mobile apps and Flutter clients must not contain `CLOUDMEDIA_API_SECRET`. Instead:

1. **Upload tokens** — your backend authorises the user and calls `createUploadToken({ folder, maxBytes,
   allowedFormats, expiresIn })` (`POST /upload/presigned`); the client uploads with the `X-Upload-Token`
   header. Ready-made: `createUploadTokenHandler()` (Next.js), `useUpload()` / `<UploadButton>` (React),
   `CloudMediaUploader` (Flutter), the token endpoints in every example.
2. **Signed form fields** (Cloudinary style) — `signUploadParams({...})` on the server returns
   `api_key`, `timestamp`, `signature` (`hex(HMAC_SHA256(secret, "k1=v1&k2=v2…"))`, fields sorted, `file`/
   `api_key`/`signature` excluded).
3. **Delivery** — unsigned URLs need no credentials. Signed URLs (`?exp=&sig=&key=` with
   `sig = base64url(HMAC_SHA256(secret, "<api_key>\n<path>\n<exp>"))`) are generated on the server.

The JS client refuses to start in a browser with a secret unless `dangerouslyAllowBrowser: true`.

## Feature matrix

| Feature | JS | Python | PHP | Dart |
|---|---|---|---|---|
| Multipart upload (path / bytes / stream / Blob) | ✓ | ✓ | ✓ | ✓ |
| Automatic resumable sessions > 32 MiB, resume by session id, `X-Part-Sha256` | ✓ | ✓ | ✓ | ✓ |
| Bulk upload (`uploadMany` client-side concurrency, `uploadBulk` → `/upload/bulk`) | ✓ | ✓ | ✓ | ✓ |
| Upload tokens / signed upload params | ✓ | ✓ | ✓ | ✓ |
| Assets: list + auto-pagination, get, update/rename/move/tags, delete/purge/restore, publish/unpublish, share, server signed URL, transform, versions, replace, copy, bulk, download | ✓ | ✓ | ✓ | ✓ |
| Folders, jobs (`waitForJob`), usage | ✓ | ✓ | ✓ | ✓ |
| URL builder + transformation options (canonical order), signed URLs, `srcset` | ✓ | ✓ | ✓ | ✓ |
| Webhook verification (`t=…,v1=…`, constant time, 300 s tolerance) | ✓ | ✓ | ✓ | ✓ |
| Framework integration | React, Next.js | Django storage + template tags | — (plain PHP / Laravel snippets) | Flutter widgets |

## Transformation options

All SDKs accept the same option names (camelCase; Python also snake_case) and emit the server's canonical
parameter order, so equal transformations hit the same cached derivative.

| Option | Param | Option | Param |
|---|---|---|---|
| `width` / `height` | `w` / `h` (px or 0–1) | `effect` / `effects` | `e` (`blur:300`, `grayscale` …; defaults filled in) |
| `aspectRatio` | `ar` (`'16:9'` → `1.7778`) | `background` | `bg` (`white`, `#fff`, `rgb:ff0000`) |
| `crop` | `c` (`fill`, `fit`, `limit`, `pad`, `scale`, `crop`, `thumb`) | `border` | `bo` (`{width, color}`) |
| `gravity` | `g` (`auto`, `center`, `north_east` …) | `watermark` | `wm`, `wmg`, `wmo`, `wms` |
| `x`, `y` | `x`, `y` (with `crop: 'crop'`) | `overlay` | `l`, `lw`, `lg`, `lx`, `ly`, `lo` |
| `quality` | `q` (1–100, `auto`) | `text` | `tx`, `txs`, `txc`, `txg`, `txf`, `txx`, `txy` |
| `format` | `f` (`auto`, `webp`, `avif` …) | `dpr` | `dpr` (1–4, `auto`) |
| `radius` | `r` (px, `max`) | `named` | `t_<name>` (alone in its step) |
| `angle` | `a` (deg, `auto`, `hflip`, `vflip`) | `flags` | `fl` (`attachment`, `progressive` …) |
| `page` | `pg` | `startOffset` / `endOffset` / `duration` | `so` / `eo` / `du` |
| `videoCodec` / `audioCodec` | `vc` / `ac` | `bitrate` / `fps` / `streamingProfile` | `br` (`800k`, `2m`) / `fps` / `sp` |

A transformation is a raw string, one options object, or a list of steps (chained with `/`). URL options:
`transformation`, `format` (file **extension**), `version`, `category` (`image|video|audio|document|archive`
→ `images|videos|audio|documents|files`), `signed`, `expiresIn`, `expiresAt`, `download` (`dl=1`); any
other key is an inline transformation option appended as the last step.

`srcset`: default widths 320, 480, 640, 768, 1024, 1280, 1600, 1920. Each width goes into the last
options step (a pixel height is scaled proportionally); otherwise a `w_<w>,c_limit` step is appended.

---

## JavaScript / TypeScript — `@cloudmedia/sdk`

```bash
npm install @cloudmedia/sdk
```

```ts
import { CloudMedia, constructWebhookEvent } from '@cloudmedia/sdk';

const cm = CloudMedia.fromEnv();                          // server-side
const asset = await cm.upload('./shoe.jpg', { folder: 'products', tags: ['shoes'], altText: 'Red shoe' });
cm.url(asset.publicId, { width: 600, height: 400, crop: 'fill', gravity: 'auto', format: 'webp' });
cm.url('private/report', { category: 'document', format: 'pdf', signed: true, expiresIn: 600 });
for await (const a of cm.assets.iterate({ folder: 'products' })) console.log(a.publicId);
const token = await cm.createUploadToken({ folder: 'user-uploads', maxBytes: 10_000_000 }); // → browser
const event = await constructWebhookEvent(rawBody, req.headers['x-cloudmedia-signature'], secret);
```

React and Next.js:

```tsx
import { CloudMediaProvider, CloudMediaImage, CloudMediaVideo, UploadButton } from '@cloudmedia/sdk/react';
<CloudMediaProvider mediaUrl="https://media.example.com" cloudName="acme" tokenEndpoint="/api/upload-token">
  <CloudMediaImage publicId="products/shoe" width={600} height={400} options={{ crop: 'fill' }} alt="Shoe" />
  <CloudMediaVideo publicId="promo/launch" hls muted playsInline />
  <UploadButton accept="image/*" onUploaded={(asset) => console.log(asset.publicId)} />
</CloudMediaProvider>

// next.config.ts → images: { loader: 'custom', loaderFile: './cloudmedia-loader.ts' }
// cloudmedia-loader.ts: export default createCloudMediaLoader({ mediaUrl: process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL, cloudName: process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME });
// app/api/upload-token/route.ts: export const POST = createUploadTokenHandler({ authorize, defaults: { maxBytes: 20e6 } });
```

Details: [packages/sdk-js/README.md](../packages/sdk-js/README.md).

## Python — `cloudmedia`

```bash
pip install cloudmedia           # pip install "cloudmedia[django]" for the Django extra
```

```python
from cloudmedia import CloudMedia, construct_webhook_event

cm = CloudMedia.from_env()
asset = cm.upload("shoe.jpg", folder="products", tags=["shoes"], alt_text="Red shoe")
print(cm.url(asset["publicId"], width=600, height=400, crop="fill", gravity="auto", format="webp"))
print(cm.signed_url("private/report", category="document", format="pdf", expires_in=600))
for a in cm.assets.iterate(folder="products"):
    print(a["publicId"])
token = cm.create_upload_token(folder="user-uploads", max_bytes=10_000_000)
event = construct_webhook_event(request.body, request.headers["X-CloudMedia-Signature"], secret)
```

Django: `INSTALLED_APPS += ["cloudmedia.django"]`, `STORAGES["default"]["BACKEND"] =
"cloudmedia.django.storage.CloudMediaStorage"`, then `{% load cloudmedia %}{% cloudmedia_image obj.photo
alt="…" width=400 crop="fill" %}`. Details: [sdks/python/README.md](../sdks/python/README.md),
[examples/django](../examples/django).

## PHP — `cloudmedia/cloudmedia-php`

PHP 8.1+ with `ext-curl`, `ext-json` and `ext-hash`, and no other runtime dependencies. Install it with
`composer require cloudmedia/cloudmedia-php`; inside this monorepo, use a path repository as in
[examples/php](../examples/php). Responses are associative arrays shaped like the DTOs in
[API.md](API.md). Errors are `CloudMedia\Exception\CloudMediaException` subclasses. Requests that get
429, 5xx or network errors are retried.

```php
use CloudMedia\CloudMedia;
use CloudMedia\Webhook;

$cm = CloudMedia::fromEnv();   // CLOUDMEDIA_API_URL, _MEDIA_URL, _CLOUD_NAME, _API_KEY, _API_SECRET

$asset = $cm->upload('/path/to/shoe.jpg', ['folder' => 'products', 'tags' => ['shoes'], 'altText' => 'Red shoe']);
echo $cm->url($asset['publicId'], ['width' => 600, 'crop' => 'fill', 'format' => 'webp']);
echo $cm->signedUrl('private/report', ['category' => 'document', 'format' => 'pdf', 'expiresIn' => 600]);

// Browsers and mobile apps get a short-lived token from your backend, never the secret.
$token = $cm->createUploadToken(['folder' => 'user-uploads', 'maxBytes' => 10_000_000]);

$event = Webhook::constructEvent(file_get_contents('php://input'), Webhook::headerFromGlobals(), $secret);
```

Files over `chunkThreshold` (32 MiB) automatically use resumable upload sessions. Full reference:
[sdks/php/README.md](../sdks/php/README.md).

## Dart & Flutter — `cloudmedia`, `cloudmedia_flutter`

`cloudmedia` is pure Dart (Dart 3), so it runs on servers, CLIs and Flutter. `cloudmedia_flutter` adds
widgets on top of it and re-exports it.

```dart
import 'package:cloudmedia/cloudmedia.dart';

final cm = CloudMedia.fromEnv();   // server side: holds the API secret
final asset = await cm.upload(UploadSource.path('photo.jpg'), const UploadOptions(folder: 'products', tags: ['shoes']));
print(cm.url(asset.publicId, {'width': 600, 'crop': 'fill', 'format': 'webp'}));
final token = await cm.createUploadToken(folder: 'user-uploads', maxBytes: 10000000);
final event = constructWebhookEvent(rawBody, request.headers['x-cloudmedia-signature'], secret);
```

In a Flutter app, which never holds the secret, wrap the app in
`CloudMediaConfigScope(mediaUrl: …, cloudName: …, tokenEndpoint: …)`. Then use:

- `CloudMediaImage(publicId: …)`: picks a responsive width from the layout and the device pixel ratio, and adds `f_auto,q_auto`;
- `CloudMediaVideoPoster`;
- `CloudMediaUploader` / `CloudMediaUploadController`: fetches an upload token from your backend's
  `tokenEndpoint`, then uploads with progress, using resumable sessions for large files.

Details: [sdks/dart/README.md](../sdks/dart/README.md),
[sdks/flutter/README.md](../sdks/flutter/README.md).

## Webhooks (all SDKs)

`X-CloudMedia-Signature: t=<unix>,v1=<hex>` where `v1 = hex(HMAC_SHA256(webhook_secret, "<t>.<raw body>"))`.
Verify against the **raw** request bytes (not re-serialised JSON), in constant time, rejecting timestamps
more than 300 s away from now. Several `v1` values may be present during secret rotation; any match is
accepted. Payload: `{ id, event, createdAt, projectId, data }`.

## Contract notes for backend implementers

These SDK behaviours are fixed by the shared vectors; the server must accept them:

* Multipart uploads send fields **before** the `file` part; `tags` is a comma list, `eager` is
  `;`-separated, booleans are `true`/`false`. JSON bodies (`/upload/sessions`, `/upload/presigned`) send
  `tags`/`eager`/`allowedFormats` as arrays.
* Resumable parts are 1-based, exactly `partSize` bytes (last part smaller), `X-Part-Sha256` is lowercase hex.
* Upload-token requests carry `X-Upload-Token` and no `Authorization` — also for `/upload/sessions/*`.
* Signed delivery: `<path>` is the percent-encoded URL path as requested (including any path prefix of the
  media URL); the query is `?exp=…&sig=…&key=…[&dl=1]`; `sig` is base64url **without** padding.
* `POST /upload/presigned` should return an absolute `uploadUrl`; SDKs fall back to `<API_URL>/api/v1/upload`.
