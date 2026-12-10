import 'dart:math' as math;

import 'package:cloudmedia/cloudmedia.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import 'config_scope.dart';
import 'image_url.dart';

/// Renders a resolved CloudMedia URL. Use it to plug in another image widget (for example
/// `CachedNetworkImage`).
typedef CloudMediaImageBuilder = Widget Function(BuildContext context, String url);

/// `Accept` sent by [CloudMediaImage] outside the web, so `f_auto` picks WebP. Flutter decodes WebP
/// on every platform, but not AVIF.
const Map<String, String> cloudMediaImageHeaders = {
  'Accept': 'image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.5',
};

/// A CloudMedia image that loads the smallest rendition its layout needs.
///
/// With `responsive: true` (the default), it measures the available width with a [LayoutBuilder]
/// (the explicit [width] wins when smaller) and multiplies it by the device pixel ratio. It then
/// picks the smallest of [widths] that is at least that large and requests it, using the same
/// width rule as `srcset()`. Placeholders, errors and fit work like [Image.network].
class CloudMediaImage extends StatelessWidget {
  const CloudMediaImage({
    super.key,
    required this.publicId,
    this.transformation,
    this.options,
    this.format,
    this.version,
    this.category,
    this.width,
    this.height,
    this.fit,
    this.alignment = Alignment.center,
    this.responsive = true,
    this.widths = defaultSrcsetWidths,
    this.autoFormat = true,
    this.placeholder,
    this.errorBuilder,
    this.semanticLabel,
    this.excludeFromSemantics = false,
    this.headers,
    this.mediaUrl,
    this.cloudName,
    this.builder,
  });

  /// Public id of the asset (may contain `/`).
  final String publicId;

  /// A transformation string, an options map, a [TransformationOptions], or a list of these
  /// (a chain).
  final Object? transformation;

  /// Alias of [transformation] for a single options map. [transformation] wins if both are set.
  final Map<String, Object?>? options;

  /// Delivery format / file extension (e.g. `webp`). When it is null and [autoFormat] is true,
  /// `f_auto` lets the server negotiate.
  final String? format;

  /// Asset version (`v<version>` segment), used to bust caches after a replace.
  final Object? version;

  /// Optional type segment (`image`, `video`, …).
  final String? category;

  /// Display width in logical pixels.
  final double? width;

  /// Display height in logical pixels.
  final double? height;
  final BoxFit? fit;
  final AlignmentGeometry alignment;

  /// Pick the rendition width from the layout (true) or request exactly [width] (false).
  final bool responsive;

  /// Candidate widths in physical pixels.
  final List<int> widths;

  /// Adds `q_auto`, plus `f_auto` when no [format] is set (both only when they are not already set).
  final bool autoFormat;

  /// Shown until the first frame is decoded.
  final Widget? placeholder;

  /// Shown when loading fails (default: a neutral box with a broken-image icon).
  final ImageErrorWidgetBuilder? errorBuilder;
  final String? semanticLabel;
  final bool excludeFromSemantics;

  /// Request headers. The default is [cloudMediaImageHeaders] outside the web.
  final Map<String, String>? headers;

  /// Overrides [CloudMediaConfigScope.mediaUrl].
  final String? mediaUrl;

  /// Overrides [CloudMediaConfigScope.cloudName].
  final String? cloudName;

  /// Custom renderer for the resolved URL (replaces [Image.network]).
  final CloudMediaImageBuilder? builder;

  /// The URL for a given layout (exposed for tests and custom widgets).
  String resolveUrl({
    required String mediaUrl,
    String? cloudName,
    double? layoutWidth,
    double devicePixelRatio = 1.0,
  }) {
    final t = transformation ?? options;
    if (!responsive || layoutWidth == null) {
      final w = width;
      return cloudMediaImageUrl(
        mediaUrl: mediaUrl,
        cloudName: cloudName,
        publicId: publicId,
        transformation: t,
        format: format,
        version: version,
        category: category,
        width: w != null && w.isFinite && w > 0 ? w.round() : null,
        autoFormat: autoFormat,
      );
    }
    return responsiveImageUrl(
      mediaUrl: mediaUrl,
      cloudName: cloudName,
      publicId: publicId,
      layoutWidth: layoutWidth,
      devicePixelRatio: devicePixelRatio,
      widths: widths,
      transformation: t,
      format: format,
      version: version,
      category: category,
      autoFormat: autoFormat,
    );
  }

  @override
  Widget build(BuildContext context) {
    final scope = CloudMediaConfigScope.maybeOf(context);
    final media = mediaUrl ?? scope?.mediaUrl;
    if (media == null || media.isEmpty) {
      throw FlutterError('CloudMediaImage needs a mediaUrl: wrap the app in CloudMediaConfigScope or pass mediaUrl.');
    }
    final cloud = cloudName ?? scope?.cloudName;
    if (!responsive) return _render(context, resolveUrl(mediaUrl: media, cloudName: cloud));
    return LayoutBuilder(builder: (context, constraints) {
      final dpr = MediaQuery.maybeDevicePixelRatioOf(context) ?? 1.0;
      var layoutWidth = constraints.hasBoundedWidth ? constraints.maxWidth : double.infinity;
      final w = width;
      if (w != null && w.isFinite && w > 0) layoutWidth = math.min(layoutWidth, w);
      if (!layoutWidth.isFinite) layoutWidth = MediaQuery.maybeSizeOf(context)?.width ?? double.infinity;
      final url = resolveUrl(mediaUrl: media, cloudName: cloud, layoutWidth: layoutWidth, devicePixelRatio: dpr);
      return _render(context, url);
    });
  }

  Widget _render(BuildContext context, String url) {
    final custom = builder;
    if (custom != null) return custom(context, url);
    final placeholderWidget = placeholder;
    return Image.network(
      url,
      width: width,
      height: height,
      fit: fit,
      alignment: alignment,
      semanticLabel: semanticLabel,
      excludeFromSemantics: excludeFromSemantics,
      headers: headers ?? (kIsWeb ? null : cloudMediaImageHeaders),
      frameBuilder: placeholderWidget == null
          ? null
          : (context, child, frame, wasSynchronouslyLoaded) =>
              wasSynchronouslyLoaded || frame != null ? child : placeholderWidget,
      errorBuilder: errorBuilder ?? _defaultError,
    );
  }

  Widget _defaultError(BuildContext context, Object error, StackTrace? stackTrace) => SizedBox(
        width: width,
        height: height,
        child: const ColoredBox(
          color: Color(0x14000000),
          child: Center(child: Icon(Icons.broken_image_outlined, size: 24, color: Color(0x61000000))),
        ),
      );
}
