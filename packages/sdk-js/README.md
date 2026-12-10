# @cloudmedia/sdk

Official JavaScript / TypeScript SDK for [CloudMedia](../../docs/SDKS.md) — Node.js (≥ 20.16), browsers,
edge runtimes, React and Next.js. Zero runtime dependencies (global `fetch`, `FormData`, `Blob`;
`node:crypto` on Node, WebCrypto elsewhere).

```bash
npm install @cloudmedia/sdk
```

| Entry point | Use it for |
|---|---|
| `@cloudmedia/sdk` | API client, uploads, URL/transformation builder, signing, webhooks |
| `@cloudmedia/sdk/react` | `<CloudMediaImage>`, `<CloudMediaVideo>`, `useUpload()`, `<UploadButton>` |
| `@cloudmedia/sdk/next` | `next/image` loader, `createUploadTokenHandler()` route handler, server helpers |

> **Security.** `apiSecret` is for servers only. Never put it in browser bundles, mobile apps or
> `NEXT_PUBLIC_*` variables — the client refuses to start in a browser with a secret unless you pass
> `dangerouslyAllowBrowser: true`. Browsers upload with short-lived **upload tokens** minted by your
> backend (`createUploadToken` / `createUploadTokenHandler`) and only build unsigned URLs.

## Configuration

```ts
import { CloudMedia } from '@cloudmedia/sdk';

const cm = new CloudMedia({
  apiUrl: 'https://api.cloud.example.com',   // `/api/v1` is appended
  mediaUrl: 'https://media.example.com',
  cloudName: 'acme',                          // omit when mediaUrl is a verified custom domain
  apiKey: process.env.CLOUDMEDIA_API_KEY,
  apiSecret: process.env.CLOUDMEDIA_API_SECRET,
  timeout: 60_000,        // per attempt, ms
  maxRetries: 2,          // 429 / 5xx / network errors, honours Retry-After
  chunkThreshold: 32 * 1024 * 1024, // larger files use resumable sessions
});
// or: CloudMedia.fromEnv() — CLOUDMEDIA_API_URL, _MEDIA_URL, _CLOUD_NAME, _API_KEY, _API_SECRET
```

Every API request uses HTTP Basic `api_key:api_secret`.

## Uploads

```ts
const asset = await cm.upload('./photos/shoe.jpg', {     // path (Node), Blob/File, bytes, stream
  folder: 'products/shoes',
  publicId: 'red-shoe',
  tags: ['shoes', 'red'],
  access: 'PUBLIC',                                        // PUBLIC | SIGNED | PRIVATE
  altText: 'Red running shoe',
  eager: [{ width: 400, crop: 'fill' }, 'w_1200'],
  onProgress: ({ ratio }) => console.log(Math.round(ratio * 100) + '%'),
});
```

Files larger than `chunkThreshold` use resumable sessions automatically
(`POST /upload/sessions` → `PUT …/parts/:n` with `X-Part-Sha256` → `POST …/complete`). Persist the
session id from `onSession` to resume after a crash: `await cm.resumeUpload(sessionId, file)`.

Bulk: `cm.uploadMany(files, { concurrency: 3, folder })` (per-file results, never throws per file) or
`cm.uploadBulk(files)` (`POST /upload/bulk`, ≤ 50 small files).

Browser uploads without the secret:

```ts
// server
const token = await cm.createUploadToken({ folder: `users/${userId}`, maxBytes: 10_000_000, allowedFormats: ['jpg', 'png', 'webp'] });
// browser
import { uploadWithToken } from '@cloudmedia/sdk';
const asset = await uploadWithToken(file, { token, onProgress: (p) => … });
```

Cloudinary-style signed form fields (server-side): `await cm.signUploadParams({ folder: 'x' })` →
`{ folder, timestamp, api_key, signature }`; send them with the file (`cm.upload(file, { signedParams })`).

## Assets, folders, jobs, usage

```ts
const page = await cm.assets.list({ folder: 'products', tags: ['red'], category: 'IMAGE', sort: 'createdAt', order: 'desc' });
for await (const a of cm.assets.iterate({ q: 'shoe' })) console.log(a.publicId);   // auto-pagination

await cm.assets.update(id, { filename: 'new.jpg', folderId, tags: ['a'], title, altText, access: 'SIGNED' });
await cm.assets.delete(id);   // recycle bin            await cm.assets.purge(id);   // ?permanent=true
await cm.assets.restore(id);  await cm.assets.publish(id);  await cm.assets.unpublish(id);
await cm.assets.share(id, { expiresIn: 86400, maxDownloads: 5, password: 's3cret' });
await cm.assets.signedUrl(id, { expiresIn: 600, transformation: { width: 300 } });   // server-signed
await cm.assets.transform(id, { width: 800, format: 'webp' });                      // render + cache
await cm.assets.versions(id); await cm.assets.replaceFile(id, newFile, { comment: 'retouch' });
await cm.assets.copy(id, { folderId }); await cm.assets.bulk('move', ids, { folderId });
const bytes = await cm.assets.download(id);  const res = await cm.assets.downloadResponse(id);

await cm.folders.create({ path: 'products/shoes' });
const job = await cm.waitForJob(jobId, { interval: 1000, timeout: 300_000 });
const usage = await cm.getUsage();
await cm.request('GET', '/tags');   // any other endpoint
```

## URLs and transformations (no network)

```ts
cm.url('products/shoe', { width: 500, height: 300, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'webp' });
// https://media.example.com/acme/w_500,h_300,c_fill,g_auto,q_auto/products/shoe.webp
cm.url('promo', { category: 'video', format: 'm3u8' });                      // HLS master playlist
cm.url('shoe', { transformation: [{ width: 800 }, { effect: 'grayscale' }], format: 'jpg', version: 3 });
cm.srcset('products/shoe', { widths: [320, 640, 1280], crop: 'fill', aspectRatio: '4:3' });
buildTransformation({ text: { text: 'Sale!', size: 48, color: 'white', gravity: 'south' } });
```

Option → parameter: `width w`, `height h`, `aspectRatio ar`, `crop c`, `gravity g`, `x`, `y`, `page pg`,
`startOffset so`, `endOffset eo`, `duration du`, `angle a`, `radius r`, `effect/effects e`, `background bg`,
`border bo`, `watermark wm…`, `overlay l…`, `text tx…`, `videoCodec vc`, `audioCodec ac`, `bitrate br`,
`fps`, `streamingProfile sp`, `dpr`, `quality q`, `format f`, `flags fl`, `named t`. Output is in the
server's canonical order, so equal transformations share one cached derivative. In `url()` the top-level
`format` is the file **extension**; `transformation.format` is the `f_` parameter.

Signed delivery URLs (`?exp=&sig=&key=`, HMAC-SHA256 of `"<api_key>\n<path>\n<exp>"`):

```ts
cm.url('private/report', { category: 'document', format: 'pdf', signed: true, expiresIn: 600 }); // Node (sync)
await cm.signedUrl('private/report', { format: 'pdf', expiresIn: 600 });                         // any runtime
```

## Webhooks

```ts
import { constructWebhookEvent, verifyWebhookSignature } from '@cloudmedia/sdk';

app.post('/webhooks/cloudmedia', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const event = await constructWebhookEvent(req.body, req.get('X-CloudMedia-Signature'), process.env.CLOUDMEDIA_WEBHOOK_SECRET!);
    console.log(event.event, event.data);
    res.sendStatus(204);
  } catch {
    res.sendStatus(400);
  }
});
```

Use the **raw** body. Default tolerance is 300 s (`{ tolerance }`); several `v1=` values (secret rotation) are accepted.

## Errors

All errors extend `CloudMediaError` (`statusCode`, `message`, `requestId`, `details`). API errors are
`CloudMediaApiError` subclasses: `ValidationError` (400/422), `AuthenticationError` (401),
`PermissionDeniedError` (403), `NotFoundError` (404), `ConflictError` (409), `PayloadTooLargeError` (413),
`RateLimitError` (429, `retryAfter`), `ServerError` (5xx). No response: `ConnectionError` / `TimeoutError`.

## React

```tsx
import { CloudMediaProvider, CloudMediaImage, CloudMediaVideo, UploadButton, useUpload } from '@cloudmedia/sdk/react';

<CloudMediaProvider mediaUrl="https://media.example.com" cloudName="acme" tokenEndpoint="/api/upload-token">
  <CloudMediaImage publicId="products/shoe" width={600} height={400} options={{ crop: 'fill', gravity: 'auto' }} alt="Red shoe" />
  <CloudMediaVideo publicId="promo/launch" hls muted playsInline />
  <UploadButton accept="image/*" fields={{ tags: ['ugc'] }} onUploaded={(asset) => console.log(asset.publicId)} />
</CloudMediaProvider>
```

`CloudMediaImage` renders `src`, `srcSet` (default widths up to 2× `width`) and `sizes`, adds `q_auto,f_auto`
unless `autoFormat={false}`, and lazy-loads. `CloudMediaVideo` uses a poster from `so_0,f_jpg` and, with `hls`,
the `.m3u8` source first (native on Safari/iOS; attach hls.js elsewhere). `useUpload({ tokenEndpoint })`
returns `{ upload, progress, status, asset, error, abort, reset }` and uploads with XHR progress.

## Next.js

```ts
// next.config.ts
export default { images: { loader: 'custom', loaderFile: './cloudmedia-loader.ts' } };

// cloudmedia-loader.ts
'use client';
import { createCloudMediaLoader } from '@cloudmedia/sdk/next';
export default createCloudMediaLoader({
  mediaUrl: process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL,
  cloudName: process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME,
});

// app/api/upload-token/route.ts
import { createUploadTokenHandler } from '@cloudmedia/sdk/next';
export const POST = createUploadTokenHandler({
  authorize: async (req) => ((await getSession(req)) ? { folder: 'user-uploads' } : false),
  defaults: { maxBytes: 20_000_000, allowedFormats: ['jpg', 'png', 'webp', 'mp4'], expiresIn: 600 },
});
```

The loader maps `<Image src="products/shoe" width={800} …/>` to `…/w_<w>,c_limit,q_<q|auto>,f_auto/products/shoe`.

## Development

```bash
npm run build -w @cloudmedia/sdk   # dist/cjs, dist/esm, dist/types
npm test -w @cloudmedia/sdk        # node:test against dist (vectors in sdks/test-vectors.json)
```
