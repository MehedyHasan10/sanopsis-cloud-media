# CloudMedia PHP SDK

Official PHP client for [CloudMedia](../../docs/API.md), the self-hosted media platform. It
handles uploads (including resumable multi-gigabyte uploads), delivery URLs and transformations,
signed URLs, upload tokens for browsers, webhook verification and the REST API.

- PHP **8.1+** with `ext-curl`, `ext-json` and `ext-hash`. No other dependencies.
- Responses are decoded JSON as associative arrays, shaped like the DTOs in [docs/API.md](../../docs/API.md)
  (`AssetDto`, `JobDto`, ...).
- Every error is a `CloudMedia\Exception\CloudMediaException`. HTTP errors use typed subclasses, and
  429 / 5xx / network errors are retried automatically.
- URLs, transformations and signatures produce the same output as every other CloudMedia SDK
  (verified against the shared [`sdks/test-vectors.json`](../test-vectors.json)).

> **Security: the API secret is for servers only.**
> Never put `CLOUDMEDIA_API_SECRET` in a browser, a mobile app (iOS, Android, Flutter), a desktop
> app or a public repository. Anyone holding it has full access to your project. Client apps ask
> **your backend** for a short-lived [upload token](#upload-tokens-for-browsers-and-mobile-apps) or
> for [pre-signed upload fields](#signed-upload-fields), and use public or signed delivery URLs.
> `var_dump()` and `print_r()` of the client mask the secret, but you should still never log the config.

## Installation

```bash
composer require cloudmedia/cloudmedia-php
```

Inside this monorepo, point Composer at the package with a path repository (see
[`examples/php/composer.json`](../../examples/php/composer.json)):

```json
{
    "repositories": [{ "type": "path", "url": "../../sdks/php" }],
    "require": { "cloudmedia/cloudmedia-php": "*@dev" }
}
```

## Configuration

```php
use CloudMedia\CloudMedia;

// From environment variables (server-side):
//   CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME,
//   CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET
$cm = CloudMedia::fromEnv();

// Or explicitly (camelCase keys; snake_case aliases such as api_key also work):
$cm = new CloudMedia([
    'apiUrl'    => 'https://api.cloud.example.com',   // "/api/v1" is appended when missing
    'mediaUrl'  => 'https://media.example.com',       // delivery origin (may contain a path prefix)
    'cloudName' => 'acme',                            // omit when mediaUrl is a verified custom domain
    'apiKey'    => getenv('CLOUDMEDIA_API_KEY'),
    'apiSecret' => getenv('CLOUDMEDIA_API_SECRET'),
]);
```

| Option | Default | Meaning |
|---|---|---|
| `apiUrl` | none | API origin. Required for API calls. |
| `mediaUrl` | none | Delivery origin. Required for `url()`, `signedUrl()` and `srcset()`. |
| `cloudName` | none | First segment of delivery URLs. Omit it for custom domains. |
| `apiKey`, `apiSecret` | none | Project credentials (`Authorization: Basic ...`). Also needed for local signing. |
| `accessToken` | none | Dashboard access token (`Authorization: Bearer ...`), an alternative to API credentials. |
| `uploadToken` | none | Upload token from `createUploadToken()`. Used for uploads when no credentials are set. |
| `timeout` | `60` | Timeout of one request attempt, in seconds. Large single-request uploads may need more. |
| `connectTimeout` | `10` | Connection timeout in seconds. |
| `maxRetries` | `2` | Retries on 429, 5xx, network errors and timeouts. |
| `maxRetryDelay` | `60` | Longest wait before a retry, in seconds. If the server asks to wait longer, the error is thrown immediately. |
| `chunkThreshold` | `33554432` (32 MiB) | Files larger than this use resumable upload sessions. |
| `partSize` | server decides | Preferred part size for resumable uploads, in bytes. |
| `headers` | `[]` | Extra headers on every API request. |
| `sleeper`, `clock` | real time | `fn(float $seconds): void` and `fn(): float` hooks, for tests. |

All durations are in **seconds**. Unknown option keys throw `ConfigurationException`, so typos fail fast.

## Quick start

```php
require __DIR__ . '/vendor/autoload.php';

use CloudMedia\CloudMedia;

$cm = CloudMedia::fromEnv();

$asset = $cm->upload('/path/to/shoe.jpg', [
    'folder' => 'products/shoes',
    'tags'   => ['shoes', 'summer'],
    'altText' => 'Red running shoe',
]);

echo $cm->url($asset['publicId'], ['width' => 600, 'crop' => 'fill', 'format' => 'webp']);
// https://media.example.com/acme/w_600,c_fill/products/shoes/shoe.webp
```

## Uploads

```php
use CloudMedia\UploadFile;

// A local path (streamed from disk, never loaded into memory):
$asset = $cm->upload('/data/catalog.pdf', ['folder' => 'docs', 'access' => 'PRIVATE']);

// Bytes already in memory, or any stream resource:
$asset = $cm->upload(UploadFile::fromString($bytes, 'avatar.png'));
$asset = $cm->upload(fopen('php://stdin', 'rb'), ['filename' => 'clip.mp4']);

// Every upload option:
$asset = $cm->upload($path, [
    'projectId'      => 'p_123',              // only needed with dashboard tokens
    'folder'         => 'products/shoes',     // folder path, created if missing
    'publicId'       => 'shoe-1',
    'access'         => 'PUBLIC',             // PUBLIC | SIGNED | PRIVATE
    'tags'           => ['shoes', 'red'],     // or 'shoes,red'
    'title'          => 'Red shoe',
    'description'    => '...',
    'altText'        => 'Red running shoe',
    'uploadPreset'   => 'catalog',
    'overwrite'      => true,
    'useFilename'    => true,
    'uniqueFilename' => false,
    'eager'          => [['width' => 300, 'crop' => 'fill'], 'w_1200'], // derivatives rendered at upload
    'wait'           => true,                 // wait for the malware scan (server default)
    'filename'       => 'shoe.jpg',           // name sent to the server
    'contentType'    => 'image/jpeg',         // default: guessed from the extension
    'onProgress'     => fn (int $loaded, int $total) => printf("%d/%d\n", $loaded, $total),
]);
```

The multipart form lists the fields first and the `file` part last, in this order: `projectId`,
`folder`, `publicId`, `access`, `tags`, `title`, `description`, `altText`, `uploadPreset`,
`overwrite`, `useFilename`, `uniqueFilename`, `eager`, `wait`, then `file`.

### Resumable uploads

Files larger than `chunkThreshold` (32 MiB) automatically use a resumable session:
`POST /upload/sessions`, then `PUT /upload/sessions/{id}/parts/{n}` for each missing part (raw
bytes with an `X-Part-Sha256` checksum), then `POST /upload/sessions/{id}/complete`. Parts are
read with `fopen`/`fseek`/`fread`, so only one part is ever held in memory. Each part request is
retried on its own.

```php
// Force a resumable session for any size, and keep the session id so you can resume after a crash:
$asset = $cm->upload('/videos/keynote.mp4', [
    'resumable' => true,
    'folder'    => 'events',
    'onSession' => function (array $session) use ($store) {
        $store->save('upload:keynote', $session['id']);
    },
    'onProgress' => fn (int $loaded, int $total) => print(round(100 * $loaded / max(1, $total)) . "%\n"),
]);

// Later, after a crash: only the parts the server does not have yet are sent.
$asset = $cm->resumeUpload($store->get('upload:keynote'), '/videos/keynote.mp4');

// Give up and release the reserved quota:
$cm->abortUploadSession($sessionId);
```

`resumeUpload()` fails with a `CloudMediaException` if the file size differs from the session or
the session is no longer `ACTIVE`. Parts are uploaded one after another (PHP is synchronous).

### Several files

```php
// One upload() per file; never throws for an individual file.
$results = $cm->uploadMany([
    '/photos/a.jpg',
    ['file' => '/photos/b.jpg', 'options' => ['publicId' => 'b-cover']],
], ['folder' => 'gallery']);
foreach ($results as $r) {
    echo $r['filename'], ': ', isset($r['error']) ? $r['error']['message'] : $r['asset']['id'], "\n";
}

// One request with up to 50 small files (POST /upload/bulk):
$response = $cm->uploadBulk(['/a.jpg', '/b.jpg'], ['folder' => 'gallery']);
```

## Delivery URLs and transformations

`url()` makes no network call:

```
{mediaUrl}/{cloudName?}/{type?}/{transformation?}/{v<version>?}/{publicId}{.ext?}
```

```php
$cm->url('products/shoe');                                   // .../acme/products/shoe
$cm->url('products/shoe', ['format' => 'jpg']);              // .../acme/products/shoe.jpg

// Inline transformation options become the last step:
$cm->url('products/shoe', ['width' => 500, 'height' => 700, 'crop' => 'fill', 'quality' => 'auto', 'format' => 'webp']);
// .../acme/w_500,h_700,c_fill,q_auto/products/shoe.webp

// A transformation as an array, a raw string, or a chain of both:
$cm->url('hero', [
    'transformation' => [
        ['width' => 1600, 'crop' => 'limit'],
        'e_grayscale',
        ['overlay' => ['publicId' => 'brand/logo', 'gravity' => 'south_east', 'width' => 120]],
    ],
    'format' => 'jpg',
]);
// .../acme/w_1600,c_limit/e_grayscale/l_brand:logo,lw_120,lg_south_east/hero.jpg

// Videos, documents, versions and downloads:
$cm->url('clip', ['category' => 'video', 'format' => 'm3u8']);                     // HLS master playlist
$cm->url('clip', ['category' => 'video', 'transformation' => ['startOffset' => 2], 'format' => 'jpg']); // poster
$cm->url('docs/catalog', ['category' => 'document', 'format' => 'pdf', 'download' => true]); // ?dl=1
$cm->url('logo', ['version' => 3, 'format' => 'png']);                             // .../v3/logo.png

// Only the transformation string:
$cm->transformation(['width' => 300, 'effect' => 'blur', 'background' => 'white']); // "w_300,e_blur:100,bg_rgb:ffffff"
```

URL-level keys: `transformation`, `format` (the file extension: it does **not** add `f_`),
`version`, `category` / `resourceType` (`image`, `video`, `audio`, `document`, `archive`),
`signed`, `expiresIn`, `expiresAt`, `download`. Every other key is a transformation option:

| Option | Param | Example |
|---|---|---|
| `width`, `height` | `w_`, `h_` | `500`, `0.5` (fraction of the original) |
| `crop` | `c_` | `fill`, `fit`, `limit`, `pad`, `scale`, `crop`, `thumb` |
| `gravity` | `g_` | `auto`, `center`, `north_east`, ... |
| `x`, `y` | `x_`, `y_` | offsets for `crop => 'crop'` |
| `aspectRatio` | `ar_` | `'16:9'` or `1.5` |
| `quality` | `q_` | `1`-`100` or `'auto'` |
| `format` (inside `transformation`) | `f_` | `auto`, `webp`, `avif`, `jpg`, `mp4`, ... |
| `radius` | `r_` | `20` or `'max'` |
| `angle` | `a_` | `90`, `'auto'`, `'hflip'`, `'vflip'` |
| `effect` / `effects` | `e_` | `'blur'`, `'blur:300'`, `['name' => 'brightness', 'value' => -20]` |
| `background` | `bg_` | `'white'`, `'#f00'`, `'rgb:ff000080'` |
| `border` | `bo_` | `['width' => 4, 'color' => 'black']` or `'4_rgb:000000'` |
| `watermark` | `wm_` (`wmg_`, `wmo_`, `wms_`) | `'brand/logo'` or `['publicId' => ..., 'gravity' => ..., 'opacity' => 60, 'scale' => 20]` |
| `overlay` | `l_` (`lw_`, `lg_`, `lx_`, `ly_`, `lo_`) | `['publicId' => 'badges/new', 'width' => 120, 'gravity' => 'north_west']` |
| `text` | `tx_` (`txs_`, `txc_`, `txg_`, `txf_`, `txx_`, `txy_`) | `'Sale!'` or `['text' => 'Sale!', 'size' => 48, 'color' => 'yellow', 'font' => 'Georgia']` |
| `dpr` | `dpr_` | `2` or `'auto'` |
| `named` | `t_` | `'thumbnail'` (must be alone in its step) |
| `flags` | `fl_` | `'progressive'` or `['lossless', 'keep_metadata']` |
| `page` | `pg_` | document page |
| `startOffset`, `endOffset`, `duration` | `so_`, `eo_`, `du_` | seconds |
| `videoCodec`, `audioCodec` | `vc_`, `ac_` | `h264`, `vp9`, `av1` / `aac`, `opus`, `none` |
| `bitrate` | `br_` | `800000`, `'800k'`, `'2m'` |
| `fps`, `streamingProfile` | `fps_`, `sp_` | `30`, `'hd'` |

The SDK always writes the parameters in the same canonical order, so equal options give
byte-identical URLs and share one cached derivative. Snake_case aliases (`aspect_ratio`,
`start_offset`, `video_codec`, ...) are accepted. Invalid options throw `TransformationException`
before any request.

### Responsive images

```php
$srcset = $cm->srcset('products/shoe', ['widths' => [320, 640, 1280], 'width' => 800, 'height' => 600, 'crop' => 'fill', 'format' => 'webp']);
// ".../w_320,h_240,c_fill/products/shoe.webp 320w, .../w_640,h_480,c_fill/products/shoe.webp 640w, ..."
printf('<img src="%s" srcset="%s" sizes="100vw" alt="">', htmlspecialchars($cm->url('products/shoe', ['width' => 800, 'format' => 'webp'])), htmlspecialchars($srcset));
```

For each width, the last options step gets that width, and a pixel height is scaled in
proportion. Without such a step, `w_<width>,c_limit` is appended. The default widths are 320,
480, 640, 768, 1024, 1280, 1600 and 1920.

### Signed URLs

Assets with `SIGNED` or `PRIVATE` access need a signed delivery URL. Signing is done locally and
needs `apiKey` and `apiSecret`, so it is **server-side only**:

```php
$url = $cm->signedUrl('private/report', ['category' => 'document', 'format' => 'pdf', 'expiresIn' => 600]);
// https://media.example.com/acme/documents/private/report.pdf?exp=1767226200&sig=...&key=cm_live_...

// Same thing:
$url = $cm->url('private/report', ['category' => 'document', 'format' => 'pdf', 'signed' => true, 'expiresAt' => time() + 600]);

// Or let the server sign it (POST /assets/:id/signed-url):
['url' => $url] = $cm->assets()->signedUrl($assetId, ['expiresIn' => 600, 'transformation' => ['width' => 800]]);
```

`sig = base64url(HMAC-SHA256(apiSecret, "<apiKey>\n<path>\n<exp>"))`, where `<path>` is the full
URL path, including any path prefix of `mediaUrl`.

## Upload tokens for browsers and mobile apps

Browsers and apps never receive the API secret. Your backend first checks **who the user is and
what they are allowed to upload**, then issues a short-lived token limited to a folder, a size and
a set of formats:

```php
// POST /api/upload-token on YOUR backend (after authenticating the user!)
$token = $cm->createUploadToken([
    'folder'         => 'users/' . $user->id,
    'maxBytes'       => 10 * 1024 * 1024,
    'allowedFormats' => ['jpg', 'png', 'webp'],
    'expiresIn'      => 600,          // seconds (30-3600)
]);
header('Content-Type: application/json');
echo json_encode($token);  // { token, expiresAt, uploadUrl, header: "X-Upload-Token" }
```

```js
// In the browser:
const { token, uploadUrl, header } = await (await fetch('/api/upload-token', { method: 'POST' })).json();
const form = new FormData();
form.append('file', fileInput.files[0]);
const asset = await (await fetch(uploadUrl, { method: 'POST', headers: { [header]: token }, body: form })).json();
```

A PHP process can also upload with a token: `new CloudMedia(['apiUrl' => ..., 'uploadToken' => $token])`,
or pass `['uploadToken' => $token]` to `upload()`.

### Signed upload fields

This is the Cloudinary-style alternative to tokens. Your server signs the exact form fields, and
the client posts them with the file to `POST /upload` without an `Authorization` header:

```php
$fields = $cm->signUploadParams(['folder' => 'users/42', 'publicId' => 'avatar', 'overwrite' => true]);
// ['folder' => 'users/42', 'publicId' => 'avatar', 'overwrite' => 'true', 'timestamp' => '...', 'api_key' => '...', 'signature' => '...']

// A PHP client posting them (no credentials needed):
(new CloudMedia(['apiUrl' => $apiUrl]))->upload($path, ['signedParams' => $fields]);
```

## Webhooks

Deliveries are `POST` requests with a JSON body `{ id, event, createdAt, projectId, data }` and an
`X-CloudMedia-Signature: t=<unix>,v1=<hex>` header. Always verify them against the **raw** request
body. Re-encoded JSON will not match.

### Plain PHP

```php
use CloudMedia\Exception\WebhookSignatureException;
use CloudMedia\Webhook;

$payload = file_get_contents('php://input');
try {
    $event = Webhook::constructEvent($payload, Webhook::headerFromGlobals(), getenv('CLOUDMEDIA_WEBHOOK_SECRET'));
} catch (WebhookSignatureException $e) {
    http_response_code(400);
    exit;
}

switch ($event['event']) {
    case 'asset.uploaded':
        // $event['data'] is the asset
        break;
    case 'job.completed':
        break;
}
http_response_code(204);
```

`Webhook::verify($payload, $header, $secret)` returns a boolean instead. Both accept a
`$tolerance` in seconds (default 300) that rejects replayed or delayed deliveries. Signatures are
compared in constant time, and every `v1` value is checked, so secret rotation works.

### Laravel

```php
// routes/api.php (no CSRF middleware on API routes)
Route::post('/webhooks/cloudmedia', \App\Http\Controllers\CloudMediaWebhookController::class);

// app/Http/Controllers/CloudMediaWebhookController.php
namespace App\Http\Controllers;

use CloudMedia\Exception\WebhookSignatureException;
use CloudMedia\Webhook;
use Illuminate\Http\Request;

class CloudMediaWebhookController
{
    public function __invoke(Request $request)
    {
        try {
            $event = Webhook::constructEvent(
                $request->getContent(),                        // raw body, not $request->all()
                $request->header('X-CloudMedia-Signature'),
                config('services.cloudmedia.webhook_secret'),
            );
        } catch (WebhookSignatureException) {
            return response()->json(['error' => 'invalid signature'], 400);
        }

        \App\Jobs\HandleCloudMediaEvent::dispatch($event);   // respond fast, work in a queue

        return response()->noContent();
    }
}
```

In Laravel, register the client as a singleton built from `config('services.cloudmedia')` rather
than `fromEnv()`, because `env()` values are unavailable once the configuration is cached:

```php
$this->app->singleton(\CloudMedia\CloudMedia::class, fn () => new \CloudMedia\CloudMedia(config('services.cloudmedia')));
```

## Assets, folders, jobs and usage

```php
$page = $cm->assets()->list(['folder' => 'products', 'tags' => ['shoes'], 'sort' => 'createdAt', 'order' => 'desc', 'pageSize' => 50]);
foreach ($cm->assets()->iterate(['category' => 'IMAGE', 'from' => new DateTimeImmutable('-7 days')]) as $asset) {
    // all pages, fetched lazily (pageSize 100)
}

$cm->assets()->get($id);
$cm->assets()->update($id, ['title' => 'New title', 'tags' => ['a', 'b'], 'folderId' => null]);
$cm->assets()->rename($id, 'new-name.jpg');
$cm->assets()->move($id, $folderId);
$cm->assets()->publish($id);                     // PUBLIC
$cm->assets()->unpublish($id);                   // PRIVATE, purges the CDN
$cm->assets()->share($id, ['expiresIn' => 86400, 'password' => 's3cret']);
$cm->assets()->transform($id, ['width' => 800, 'format' => 'avif']); // render + cache a derivative
$cm->assets()->replaceFile($id, '/new/version.jpg', ['comment' => 'retouched']);
$cm->assets()->versions($id);
$cm->assets()->restoreVersion($id, 2);
$cm->assets()->downloadTo($id, '/tmp/original.jpg');  // streams to disk
$cm->assets()->bulk('tag', [$id1, $id2], ['tags' => ['sale']]);
$cm->assets()->delete($id);                      // recycle bin
$cm->assets()->restore($id);
$cm->assets()->purge($id);                       // permanent (DELETE ?permanent=true)

$cm->folders()->create(['path' => 'products/shoes/2026']);   // creates intermediate folders
$cm->folders()->list(['parentId' => 'root']);

$job = $cm->assets()->processVideo($id, 'hls');
$job = $cm->waitForJob($job['id'], ['interval' => 2, 'timeout' => 600]); // COMPLETED, FAILED or CANCELLED
$usage = $cm->getUsage();

// Endpoints without a dedicated method (path relative to /api/v1):
$hooks = $cm->request('GET', '/webhooks', ['projectId' => $projectId]);
```

## Error handling

```php
use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Exception\NotFoundException;
use CloudMedia\Exception\RateLimitException;
use CloudMedia\Exception\ValidationException;

try {
    $asset = $cm->assets()->get($id);
} catch (NotFoundException $e) {
    // 404
} catch (ValidationException $e) {
    var_dump($e->getDetails());                     // validation messages
} catch (RateLimitException $e) {
    sleep((int) ceil($e->getRetryAfter() ?? 1));
} catch (CloudMediaException $e) {
    error_log(sprintf('[%d] %s (request %s)', $e->getStatusCode(), $e->getMessage(), $e->getRequestId() ?? '-'));
}
```

| Exception | When |
|---|---|
| `ValidationException` | 400, 422 |
| `AuthenticationException` | 401 |
| `PermissionDeniedException` | 403 |
| `NotFoundException` | 404 |
| `ConflictException` | 409 |
| `PayloadTooLargeException` | 413 |
| `RateLimitException` | 429 (`getRetryAfter()` in seconds) |
| `ServerException` | 5xx |
| `ApiException` | parent of the above, and any other HTTP error (`getHeaders()`, `getBody()`) |
| `ConnectionException` / `TimeoutException` | no response received (`getStatusCode()` is 0) |
| `TransformationException` | invalid URL or transformation options (raised locally) |
| `WebhookSignatureException` | invalid, expired or malformed webhook signature |
| `ConfigurationException` | missing `apiUrl` / `mediaUrl` / credentials, unknown config key |

Every exception has `getStatusCode()`, `getMessage()`, `getRequestId()` (from the error envelope
or the `X-Request-Id` header), `getDetails()` and `getErrorName()`.

Requests that fail with 429, a 5xx status, a network error or a timeout are retried up to
`maxRetries` times. The wait comes from the `Retry-After` header or `details.retryAfterSeconds`.
Without either, the SDK backs off exponentially from 0.5 s with jitter. If the server asks for a
longer wait than `maxRetryDelay`, the SDK throws at once instead of blocking.

## Testing your code

The HTTP layer is pluggable. Implement `CloudMedia\Http\TransportInterface` (one method:
`send(Request): Response`) to record requests or to use another HTTP client, then pass it as the
second constructor argument: `new CloudMedia($config, $transport)`. Inject `sleeper` and `clock` to
avoid real waits in retries and `waitForJob()`. See [`tests/Support/FakeTransport.php`](tests/Support/FakeTransport.php).

## Development

```bash
cd sdks/php
composer install
composer test        # PHPUnit, including every case of sdks/test-vectors.json
```

## License

MIT
