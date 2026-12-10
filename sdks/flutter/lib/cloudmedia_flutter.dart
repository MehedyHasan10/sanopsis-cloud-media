/// Flutter widgets for CloudMedia.
///
/// ```dart
/// CloudMediaConfigScope(
///   mediaUrl: 'https://media.example.com',
///   cloudName: 'demo',
///   child: CloudMediaImage(publicId: 'products/shoe', transformation: {'crop': 'fill', 'aspectRatio': '4:3'}),
/// );
/// ```
///
/// Nothing here needs (or accepts) the API secret. Uploads use short-lived upload tokens minted
/// by your backend ([CloudMediaUploader]).
///
/// Re-exports `package:cloudmedia` except its `TimeoutException`, which would clash with
/// `dart:async` in app code. Use `CloudMediaTimeoutException` (or catch `ConnectionException`)
/// instead.
library;

export 'package:cloudmedia/cloudmedia.dart' hide TimeoutException;

export 'src/cloudmedia_image.dart';
export 'src/config_scope.dart';
export 'src/image_url.dart';
export 'src/uploader.dart';
export 'src/video_poster.dart';
