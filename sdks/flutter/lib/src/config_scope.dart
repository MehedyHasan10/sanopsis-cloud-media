import 'package:cloudmedia/cloudmedia.dart';
import 'package:flutter/widgets.dart';

/// Provides the public delivery configuration to [CloudMediaImage] and friends.
///
/// Only public values belong here: the media origin, the cloud name, optionally the public API
/// origin and your backend's upload-token endpoint. NEVER put the API secret in an app.
class CloudMediaConfigScope extends InheritedWidget {
  const CloudMediaConfigScope({
    super.key,
    required this.mediaUrl,
    this.cloudName,
    this.apiUrl,
    this.tokenEndpoint,
    required super.child,
  });

  /// Media delivery origin, e.g. `https://media.example.com`.
  final String mediaUrl;

  /// Project cloud name. Null when [mediaUrl] is a verified custom domain.
  final String? cloudName;

  /// Public API origin. It is only used for uploads when a token response has no `uploadUrl`.
  final String? apiUrl;

  /// Endpoint on YOUR backend that returns an upload token (see [CloudMediaUploader]).
  final Uri? tokenEndpoint;

  /// The nearest scope, or null.
  static CloudMediaConfigScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<CloudMediaConfigScope>();

  /// The nearest scope. Throws a [FlutterError] when there is none.
  static CloudMediaConfigScope of(BuildContext context) {
    final scope = maybeOf(context);
    if (scope == null) {
      throw FlutterError('No CloudMediaConfigScope found. Wrap your app in CloudMediaConfigScope('
          'mediaUrl: ..., cloudName: ..., child: ...) or pass mediaUrl to the widget.');
    }
    return scope;
  }

  /// URL-building configuration (no credentials).
  UrlConfig get urlConfig => UrlConfig(mediaUrl: mediaUrl, cloudName: cloudName);

  /// Delivery URL for [publicId] (see `CloudMedia.url` for the option keys; no signing).
  String url(String publicId, [Map<String, Object?> options = const {}]) => buildUrl(urlConfig, publicId, options);

  @override
  bool updateShouldNotify(CloudMediaConfigScope oldWidget) =>
      mediaUrl != oldWidget.mediaUrl ||
      cloudName != oldWidget.cloudName ||
      apiUrl != oldWidget.apiUrl ||
      tokenEndpoint != oldWidget.tokenEndpoint;
}
