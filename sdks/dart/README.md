# cloudmedia (Dart)

Official Dart SDK for [CloudMedia](../../README.md), the self-hosted media platform. It is pure Dart,
so it runs on servers, in CLIs and in Flutter apps (mobile, desktop and web). For Flutter widgets,
see [`cloudmedia_flutter`](../flutter).

Features:

- Uploads: single request, resumable (parallel parts, resume after a crash), many files, bulk, and
  upload tokens.
- Asset, folder, job and usage APIs.
- Delivery URLs with transformations, `srcset`, and signed URLs.
- Upload signatures and webhook verification.

> **Security.** `apiSecret` is for servers only. Never put it in a Flutter, mobile or browser
> app. Apps ask **your backend** for a short-lived upload token (`createUploadToken`) and upload
> with `uploadWithToken`. Delivery URLs need no secret. Signed URLs must be minted on the server.

## Install

```yaml
# pubspec.yaml
dependencies:
  cloudmedia:
    path: ../sdks/dart   # or a git / hosted reference
```

## Quick start (server / CLI)

```dart
import 'package:cloudmedia/cloudmedia.dart';

Future<void> main() async {
  // CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET
  final cm = CloudMedia.fromEnv();

  final asset = await cm.upload(
    UploadSource.path('photo.jpg'),
    const UploadOptions(folder: 'products', tags: ['shoes'], eager: ['w_400,c_fill']),
  );

  print(cm.url(asset.publicId, {'width': 600, 'crop': 'fill', 'format': 'webp'}));
  print(cm.srcset(asset.publicId, {'widths': [320, 640, 1280]}));
  print(cm.signedUrl(asset.publicId, {'expiresIn': 600})); // server-side only

  await for (final a in cm.assets.iterate(const AssetListParams(folder: 'products'))) {
    print('${a.publicId} ${a.status}');
  }
  cm.close();
}
```

A longer example is in [`example/main.dart`](example/main.dart).

## Configuration

| Option | Env (`fromEnv`) | Default | Notes |
|---|---|---|---|
| `apiUrl` | `CLOUDMEDIA_API_URL` | — | `/api/v1` is appended once. |
| `mediaUrl` | `CLOUDMEDIA_MEDIA_URL` | — | Delivery origin (may have a path prefix). |
| `cloudName` | `CLOUDMEDIA_CLOUD_NAME` | — | Leave it out for a verified custom domain. |
| `apiKey` / `apiSecret` | `CLOUDMEDIA_API_KEY` / `CLOUDMEDIA_API_SECRET` | — | Basic auth and signing. **Server only.** |
| `uploadToken` | — | — | Sent as `X-Upload-Token` for uploads when there are no credentials. |
| `timeout` | — | 60 s | Per attempt. |
| `maxRetries` | — | 2 | Retries 429, 5xx, network errors and timeouts. |
| `maxRetryDelay` | — | 60 s | A longer server `Retry-After` fails fast. |
| `chunkThreshold` | — | 32 MiB | Uploads above this size use resumable sessions. |
| `partSize` | — | server decides | Preferred part size. |
| `partConcurrency` | — | 3 | Number of parts uploaded in parallel. |

`httpClient` (`package:http` `Client`), `sleep` and `clock` can be injected. Tests use
`MockClient` and a no-op sleeper.

## Uploads

```dart
UploadSource.bytes(bytes, 'photo.jpg');                       // in memory
UploadSource.path('/data/video.mp4');                         // dart:io only, read by range
UploadSource.stream(() => file.openRead(), size, 'clip.mp4',  // any re-openable stream
    openRange: (start, end) => file.openRead(start, end));    // optional: parallel parts
```

- `upload(file, options)`: fields are sent first in a fixed order (projectId, folder, publicId,
  access, tags, title, description, altText, uploadPreset, overwrite, useFilename,
  uniqueFilename, eager, wait), then the `file` part. Above `chunkThreshold` it switches to a
  resumable session.
- `uploadResumable(file, options)` / `resumeUpload(sessionId, file)`: store `session.id` from
  `onSession`. On resume, parts the server already has are skipped. Each part carries
  `X-Part-Sha256`.
- `uploadMany(files, concurrency: 3)` never throws for a single file; check `result.error`.
  `uploadBulk(files)` sends one `POST /upload/bulk`.
- `createUploadToken(...)` runs on your server. `uploadWithToken(file, token)` runs in the app.
- `signUploadParams(params)` runs on your server. Then upload with
  `UploadOptions(signedParams: ...)`.

## Resources

`assets` methods: `list`, `iterate`, `listAll`, `get`, `update`, `rename`, `move`, `setTags`,
`delete`, `purge`, `restore`, `publish`, `unpublish`, `share`, `listShares`, `revokeShare`,
`signedUrl`, `transform`, `versions`, `restoreVersion`, `replaceFile`, `copy`, `favorite`,
`unfavorite`, `embed`, `derivatives`, `analyze`, `processVideo`, `bulk`, `download`,
`downloadStream`, `downloadToFile`, `bulkDownload`, `bulkDownloadStream`, `duplicates` and `tags`.

Other resources:

- `folders`: `list`, `create`, `update`, `rename`, `move`, `delete`.
- `jobs`: `list`, `get`, `retry`, `cancel`, `wait`.
- `usage`: `get`.
- Client shortcuts: `getJob`, `waitForJob`, `getUsage`, and `request(method, path, query:, body:)`
  for any endpoint without its own method.

## Transformations and URLs

```dart
Transformation.build({'width': 500, 'height': 300, 'crop': 'fill', 'quality': 'auto'}); // w_500,h_300,c_fill,q_auto
Transformation.build(const TransformationOptions(width: 800, effect: 'sepia'));         // w_800,e_sepia:80
cm.url('products/shoe', {'transformation': 't_thumbnail', 'format': 'jpg', 'version': 3});
```

Option keys are camelCase. snake_case aliases are also accepted (`aspect_ratio`, `start_offset`, ...).
In `url()`, the `format` key sets the file extension and does not add `f_`. Any other
transformation key is added inline as the last step.

## Webhooks

```dart
final event = constructWebhookEvent(rawBody, request.headers['x-cloudmedia-signature'], secret);
```

Pass the raw body (a `String` or bytes), never re-serialised JSON. The default tolerance is 300 s.
Use `verifyWebhookSignature` if you want a `bool` result instead.

## Errors

The base class is `CloudMediaException`. It has `statusCode` (0 when there was no response),
`message`, `requestId` and `details`. Subclasses: `ValidationException`, `AuthenticationException`,
`PermissionDeniedException`, `NotFoundException`, `ConflictException`, `PayloadTooLargeException`,
`RateLimitException` (`retryAfter`), `ServerException`, `ConnectionException`, `TimeoutException`,
`TransformationException`, `WebhookSignatureException` and `ConfigurationException`.

`TimeoutException` has the same name as `dart:async`'s class. If you import both, use
`import 'dart:async' hide TimeoutException;` or the `CloudMediaTimeoutException` alias.

## Tests

```sh
cd sdks/dart
dart pub get
dart test            # includes test/vectors_test.dart (every case of ../test-vectors.json)
```
