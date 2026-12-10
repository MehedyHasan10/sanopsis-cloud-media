# cloudmedia_flutter

Flutter widgets for [CloudMedia](../../README.md), built on the [`cloudmedia`](../dart) Dart SDK
(which it re-exports, except for `TimeoutException`).

- `CloudMediaConfigScope`: an `InheritedWidget` holding the public delivery config (`mediaUrl`,
  `cloudName`, and optionally `apiUrl` and `tokenEndpoint`).
- `CloudMediaImage`: a responsive `Image.network`. It measures its slot with `LayoutBuilder`,
  multiplies by the device pixel ratio, and requests the smallest of
  `[320, 480, 640, 768, 1024, 1280, 1600, 1920]` that is large enough. It uses the same width rule
  as `srcset()`, adds `q_auto` and `f_auto` (and sends `Accept: image/webp,…` so the server never
  returns AVIF, which Flutter can't decode). It supports placeholders, `errorBuilder` and a custom
  `builder` (for example `CachedNetworkImage`).
- `CloudMediaVideoPoster`: the poster frame of a video (`videos/so_0,f_jpg/<id>.jpg`).
- `CloudMediaUploader` and `CloudMediaUploadController`: get an upload token from **your
  backend**, then upload with `X-Upload-Token` and progress. Large files use resumable sessions.
- Pure helpers you can unit-test: `pickResponsiveWidth`, `cloudMediaImageUrl`,
  `responsiveImageUrl`, `cloudMediaVideoPosterUrl`.

> **Never put `CLOUDMEDIA_API_SECRET` (or the API key) in a Flutter app.** Anything shipped in an
> app binary or web bundle is public. The app only knows the media URL, the cloud name, and the URL
> of your own token endpoint. Your backend holds the credentials and calls `createUploadToken`.
> Examples are the Next.js `createUploadTokenHandler`, the PHP or Python SDK, or a Dart server
> using `CloudMedia.fromEnv().createUploadToken(...)`.

## Install

```yaml
dependencies:
  cloudmedia_flutter:
    path: ../sdks/flutter
```

## Usage

```dart
import 'package:cloudmedia_flutter/cloudmedia_flutter.dart';
import 'package:flutter/material.dart';

void main() => runApp(CloudMediaConfigScope(
      mediaUrl: const String.fromEnvironment('CLOUDMEDIA_MEDIA_URL'),
      cloudName: const String.fromEnvironment('CLOUDMEDIA_CLOUD_NAME'),
      child: const MaterialApp(home: ProductCard()),
    ));

class ProductCard extends StatelessWidget {
  const ProductCard({super.key});

  @override
  Widget build(BuildContext context) => CloudMediaImage(
        publicId: 'products/shoe',
        transformation: const {'crop': 'fill', 'gravity': 'auto', 'aspectRatio': '4:3'},
        fit: BoxFit.cover,
        placeholder: const ColoredBox(color: Color(0xFFEEEEEE)),
      );
}
```

Uploading:

```dart
final uploader = CloudMediaUploader(
  tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'), // YOUR backend
  tokenHeaders: {'Authorization': 'Bearer $sessionToken'},              // auth to your backend
);
final asset = await uploader.upload(
  UploadSource.stream(() => xfile.openRead(), await xfile.length(), xfile.name,
      openRange: (start, end) => xfile.openRead(start, end)),
  options: const UploadOptions(tags: ['mobile']),
  onProgress: (p) => setState(() => progress = p.ratio),
);
```

The token endpoint receives `POST {filename, size, type}`. It must answer
`{token, expiresAt, uploadUrl?, header?}` (the response of `createUploadToken`) after checking
that the user is allowed to upload.

## Tests

```sh
cd sdks/flutter
flutter pub get
flutter test
```

See [`examples/flutter`](../../examples/flutter) for a complete app.
