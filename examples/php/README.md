# CloudMedia PHP examples

Small, runnable scripts that use the [CloudMedia PHP SDK](../../sdks/php). Composer installs the
SDK from this monorepo through a path repository.

## Setup

Requires PHP 8.1+ with `ext-curl`, `ext-json` and `ext-hash`, plus Composer.

```bash
cd examples/php
composer install
```

Set the environment variables. Use a project API key from the dashboard (**Settings > API keys**):

| Variable | Example | Used by |
|---|---|---|
| `CLOUDMEDIA_API_URL` | `https://api.cloud.example.com` | all |
| `CLOUDMEDIA_MEDIA_URL` | `https://media.example.com` | quickstart (URLs) |
| `CLOUDMEDIA_CLOUD_NAME` | `acme` | quickstart (URLs) |
| `CLOUDMEDIA_API_KEY` | `cm_live_...` | quickstart, upload-token |
| `CLOUDMEDIA_API_SECRET` | `...` | quickstart, upload-token (**server-side only**) |
| `CLOUDMEDIA_WEBHOOK_SECRET` | `whsec_...` | webhook (shown once when you create the webhook) |

```bash
export CLOUDMEDIA_API_URL=http://localhost:3000
export CLOUDMEDIA_MEDIA_URL=http://localhost:3001
export CLOUDMEDIA_CLOUD_NAME=demo
export CLOUDMEDIA_API_KEY=cm_test_...
export CLOUDMEDIA_API_SECRET=...
```

On Windows PowerShell, use `$env:CLOUDMEDIA_API_URL = "http://localhost:3000"` and so on.

> The API secret must stay on servers and in CLI tools. Browsers and mobile apps get an upload
> token from an endpoint like `upload-token.php`.

## Scripts

### `quickstart.php`: upload, list, URLs, delete

```bash
php quickstart.php ./photo.jpg
```

Uploads the file into `examples/php` with progress output, lists the newest assets of that
folder, prints a transformation URL, a `srcset` and a 10-minute signed URL, then moves the asset
to the recycle bin.

### `upload-token.php`: tokens for browser uploads

```bash
CLOUDMEDIA_EXAMPLE_ALLOW_ANONYMOUS=1 php -S localhost:8080 upload-token.php
curl -X POST http://localhost:8080/
```

Returns `{ token, expiresAt, uploadUrl, header }`. The browser posts the file to `uploadUrl`
with the `X-Upload-Token` header, and the secret never leaves the server. The script refuses
anonymous callers unless `CLOUDMEDIA_EXAMPLE_ALLOW_ANONYMOUS=1` is set: put your own
authentication where the comment says so.

### `webhook.php`: verified webhook receiver

```bash
CLOUDMEDIA_WEBHOOK_SECRET=whsec_... php -S localhost:8081 webhook.php
```

The script verifies `X-CloudMedia-Signature` against the raw body. It answers `400` when the
signature is invalid or expired, and `204` after it handles the event. To test it locally,
expose the port (for example with a tunnel), register the URL as a webhook, then use **Send
test** in the dashboard.

You can also sign a payload yourself:

```bash
php -r 'require "vendor/autoload.php"; $b = "{\"id\":\"evt_1\",\"event\":\"asset.uploaded\",\"data\":{}}"; echo CloudMedia\Webhook::sign($b, getenv("CLOUDMEDIA_WEBHOOK_SECRET")), PHP_EOL;'
```

Send the printed value as the `X-CloudMedia-Signature` header with the same body.
