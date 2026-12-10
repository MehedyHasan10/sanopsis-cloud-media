// Pure URL-selection logic used by the widgets (no Flutter imports, unit-testable).
import 'package:cloudmedia/cloudmedia.dart';

/// Picks the smallest candidate width that is at least `layoutWidth × devicePixelRatio`. If none
/// is large enough, it returns the largest. Candidates are rounded, de-duplicated and sorted the
/// same way as `srcset()`. A non-finite or non-positive [layoutWidth] selects the largest
/// candidate.
int pickResponsiveWidth(double layoutWidth, double devicePixelRatio, {List<int> widths = defaultSrcsetWidths}) {
  final candidates = normalizeSrcsetWidths(widths);
  if (candidates.isEmpty) throw ArgumentError.value(widths, 'widths', 'must contain a positive width');
  if (!layoutWidth.isFinite || layoutWidth <= 0) return candidates.last;
  final dpr = devicePixelRatio.isFinite && devicePixelRatio > 0 ? devicePixelRatio : 1.0;
  // Small tolerance so float noise (213.33 × 3 = 640.0000001) does not skip a candidate.
  final target = layoutWidth * dpr - 0.01;
  for (final w in candidates) {
    if (w >= target) return w;
  }
  return candidates.last;
}

Map<String, Object?>? _stepMap(Object? step) {
  if (step is TransformationOptions) return step.toMap();
  if (step is Map) return {for (final e in step.entries) e.key.toString(): e.value};
  return null;
}

List<Object?> _toChain(Object? t) {
  if (t == null || t == '') return <Object?>[];
  if (t is List) return <Object?>[...t];
  return <Object?>[t];
}

/// Puts `q_auto` (and `f_auto` when no file extension is requested) into the last options step,
/// appending a step when the chain ends with a raw string. Values that are already set are kept.
List<Object?> _withAuto(List<Object?> chain, {required bool enabled, required bool hasExtension}) {
  if (!enabled) return chain;
  final last = chain.isEmpty ? null : _stepMap(chain.last);
  if (last != null) {
    return [
      ...chain.sublist(0, chain.length - 1),
      {
        ...last,
        'quality': last['quality'] ?? 'auto',
        if (!hasExtension) 'format': last['format'] ?? 'auto',
      },
    ];
  }
  return [
    ...chain,
    {'quality': 'auto', if (!hasExtension) 'format': 'auto'},
  ];
}

/// Builds an image URL the way [CloudMediaImage] does.
///
/// With a [width], the width goes into the last options step and a pixel height is scaled
/// proportionally. Without an options step, a `w_<width>,c_limit` step is appended. This is the
/// same rule as `srcset()`. [autoFormat] adds `q_auto`, plus `f_auto` when [format] (the file
/// extension) is not set.
String cloudMediaImageUrl({
  required String mediaUrl,
  String? cloudName,
  required String publicId,
  Object? transformation,
  String? format,
  Object? version,
  String? category,
  int? width,
  bool autoFormat = true,
}) {
  final base = <String, Object?>{
    if (format != null && format.isNotEmpty) 'format': format,
    if (version != null) 'version': version,
    if (category != null) 'category': category,
  };
  var chain = _toChain(transformation);
  if (width != null && width > 0) {
    chain = _toChain(withWidth({...base, 'transformation': chain}, width)['transformation']);
  }
  chain = _withAuto(chain, enabled: autoFormat, hasExtension: base.containsKey('format'));
  return buildUrl(UrlConfig(mediaUrl: mediaUrl, cloudName: cloudName), publicId, {...base, 'transformation': chain});
}

/// [cloudMediaImageUrl] using the width chosen by [pickResponsiveWidth].
String responsiveImageUrl({
  required String mediaUrl,
  String? cloudName,
  required String publicId,
  required double layoutWidth,
  required double devicePixelRatio,
  List<int> widths = defaultSrcsetWidths,
  Object? transformation,
  String? format,
  Object? version,
  String? category,
  bool autoFormat = true,
}) =>
    cloudMediaImageUrl(
      mediaUrl: mediaUrl,
      cloudName: cloudName,
      publicId: publicId,
      transformation: transformation,
      format: format,
      version: version,
      category: category,
      width: pickResponsiveWidth(layoutWidth, devicePixelRatio, widths: widths),
      autoFormat: autoFormat,
    );

/// Poster frame of a video: `videos/<so_offset,f_jpg>/<publicId>.jpg` (plus a width when given).
String cloudMediaVideoPosterUrl({
  required String mediaUrl,
  String? cloudName,
  required String publicId,
  num offset = 0,
  Map<String, Object?> transformation = const {},
  String format = 'jpg',
  Object? version,
  int? width,
}) {
  final frame = <String, Object?>{'startOffset': offset, ...transformation};
  frame['format'] ??= format;
  final extension = '${frame['format']}';
  final options = <String, Object?>{
    'category': 'video',
    'transformation': frame,
    'format': extension,
    if (version != null) 'version': version,
  };
  return buildUrl(
    UrlConfig(mediaUrl: mediaUrl, cloudName: cloudName),
    publicId,
    width != null && width > 0 ? withWidth(options, width) : options,
  );
}
