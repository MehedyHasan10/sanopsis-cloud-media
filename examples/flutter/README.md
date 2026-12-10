# CloudMedia: Flutter example

A small app built with [`cloudmedia_flutter`](../../sdks/flutter). It shows:

- `CloudMediaConfigScope`, which provides the public delivery config.
- A gallery of `CloudMediaImage` tiles: square `c_fill,g_auto` crops. Each tile's width is picked
  from its size × the device pixel ratio.
- A detail page with plain delivery URLs.
- An **Upload** button. It picks a photo (`image_picker`), asks **your backend** for an upload token
  at `UPLOAD_TOKEN_ENDPOINT`, then uploads with `X-Upload-Token` and shows progress.

## Configuration

Only public values are compiled into the app, passed with `--dart-define`:

| Define | Required | Example | Purpose |
|---|---|---|---|
| `CLOUDMEDIA_MEDIA_URL` | yes | `https://media.example.com` (dev: `http://10.0.2.2:4100` on the Android emulator, `http://localhost:4100` elsewhere) | Delivery origin |
| `CLOUDMEDIA_CLOUD_NAME` | yes (unless custom domain) | `demo` | Project cloud name |
| `UPLOAD_TOKEN_ENDPOINT` | for uploads | `https://app.example.com/api/upload-token` | **Your** backend endpoint that returns an upload token |
| `CLOUDMEDIA_API_URL` | no | `https://api.example.com` | Public API origin. It is only used when the token response has no `uploadUrl`. |
| `CLOUDMEDIA_DEMO_PUBLIC_IDS` | no | `sample,products/shoe` | Public ids shown at start-up |

`CLOUDMEDIA_API_KEY` and `CLOUDMEDIA_API_SECRET` must **only** exist on the backend that issues
tokens. Never pass them with `--dart-define`: anything in an app binary or web bundle can be
extracted.

## The token endpoint (your backend)

The app sends `POST UPLOAD_TOKEN_ENDPOINT` with the JSON body `{ "filename", "size", "type" }`.
The backend must:

1. authenticate the user (the app can send headers through `CloudMediaUploader(tokenHeaders: …)`),
2. call `createUploadToken` with the server SDK, and constrain it (folder, `maxBytes`,
   `allowedFormats`, `access: PUBLIC` so the gallery can show the result, short `expiresIn`),
3. return the response unchanged: `{ "token", "expiresAt", "uploadUrl", "header" }`.

Ready-made endpoints are in [`examples/nextjs`](../nextjs) (`createUploadTokenHandler`) and
[`examples/php`](../php). A Dart backend can do the same:

```dart
// server only: CLOUDMEDIA_API_URL / _API_KEY / _API_SECRET in the environment
final cm = CloudMedia.fromEnv();
final token = await cm.createUploadToken(
  folder: 'flutter-example', access: AssetAccess.public, maxBytes: 20 << 20,
  allowedFormats: ['jpg', 'png', 'webp', 'heic'], expiresIn: 300,
);
return Response.ok(jsonEncode(token.toJson()), headers: {'content-type': 'application/json'});
```

## Run

The repository only contains `lib/` and `pubspec.yaml`. Generate the platform folders once:

```sh
cd examples/flutter
flutter create . --platforms=android,ios,web,macos
flutter pub get
flutter run \
  --dart-define=CLOUDMEDIA_MEDIA_URL=http://10.0.2.2:4100 \
  --dart-define=CLOUDMEDIA_CLOUD_NAME=demo \
  --dart-define=UPLOAD_TOKEN_ENDPOINT=http://10.0.2.2:3001/api/upload-token
```

Platform notes:

- **iOS / macOS**: add `NSPhotoLibraryUsageDescription` to `ios/Runner/Info.plist`. On macOS,
  also add the network-client and user-selected-files entitlements.
- **Android**: for plain `http://` development URLs, add `android:usesCleartextTraffic="true"` to
  the `<application>` tag in `AndroidManifest.xml`.
- **Web**: the media origin and your token endpoint must allow your app's origin (CORS).

Uploaded files may answer `202 SCANNING` until the malware scan finishes. Their thumbnail shows
the error placeholder until the asset is `READY`.
