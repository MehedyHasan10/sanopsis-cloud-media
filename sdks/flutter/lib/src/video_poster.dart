import 'package:flutter/widgets.dart';

import 'cloudmedia_image.dart';

/// The poster frame of a CloudMedia video (frame at [offset] seconds, JPEG by default), loaded
/// responsively like [CloudMediaImage].
///
/// Use it as the thumbnail of a video player. You get the HLS stream with
/// `scope.url(publicId, {'category': 'video', 'format': 'm3u8'})`.
class CloudMediaVideoPoster extends StatelessWidget {
  const CloudMediaVideoPoster({
    super.key,
    required this.publicId,
    this.offset = 0,
    this.transformation = const {},
    this.format = 'jpg',
    this.version,
    this.width,
    this.height,
    this.fit = BoxFit.cover,
    this.responsive = true,
    this.placeholder,
    this.errorBuilder,
    this.semanticLabel,
    this.mediaUrl,
    this.cloudName,
    this.builder,
  });

  final String publicId;

  /// Frame position in seconds (`so_`).
  final num offset;

  /// Extra options for the frame step (crop, gravity, effects, …).
  final Map<String, Object?> transformation;

  /// Poster image format / extension.
  final String format;
  final Object? version;
  final double? width;
  final double? height;
  final BoxFit? fit;
  final bool responsive;
  final Widget? placeholder;
  final ImageErrorWidgetBuilder? errorBuilder;
  final String? semanticLabel;
  final String? mediaUrl;
  final String? cloudName;
  final CloudMediaImageBuilder? builder;

  /// Options of the poster frame step: `{startOffset, …transformation, format}`.
  Map<String, Object?> get frameStep {
    final step = <String, Object?>{'startOffset': offset, ...transformation};
    step['format'] ??= format;
    return step;
  }

  @override
  Widget build(BuildContext context) {
    final step = frameStep;
    return CloudMediaImage(
      publicId: publicId,
      transformation: step,
      format: '${step['format']}',
      category: 'video',
      version: version,
      width: width,
      height: height,
      fit: fit,
      responsive: responsive,
      autoFormat: false,
      placeholder: placeholder,
      errorBuilder: errorBuilder,
      semanticLabel: semanticLabel,
      mediaUrl: mediaUrl,
      cloudName: cloudName,
      builder: builder,
    );
  }
}
