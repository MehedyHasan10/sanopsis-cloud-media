/// Delivery URL building (no network).
///
/// ```
/// {mediaUrl}/{cloudName?}/{type?}/{transformation?}/{v<version>?}/{publicId}.{ext}
/// ```
///
/// Signed delivery URLs: `sig = base64url(HMAC_SHA256(api_secret, "<api_key>\n<path>\n<exp>"))`
/// appended as `?exp=&sig=&key=` (server-side only: needs the API secret).
library;

import 'crypto_utils.dart';
import 'errors.dart';
import 'numbers.dart';
import 'transformation.dart';

/// Asset category → URL type segment.
const Map<String, String> categoryUrlSegments = {
  'IMAGE': 'images',
  'VIDEO': 'videos',
  'AUDIO': 'audio',
  'DOCUMENT': 'documents',
  'ARCHIVE': 'files',
};

const Map<String, String> _typeAliases = {
  'image': 'IMAGE',
  'images': 'IMAGE',
  'video': 'VIDEO',
  'videos': 'VIDEO',
  'audio': 'AUDIO',
  'document': 'DOCUMENT',
  'documents': 'DOCUMENT',
  'archive': 'ARCHIVE',
  'archives': 'ARCHIVE',
  'file': 'ARCHIVE',
  'files': 'ARCHIVE',
};

/// URL option keys that are not transformation options.
const Set<String> urlOnlyKeys = {
  'transformation', 'format', 'version', 'category', 'resourceType', //
  'signed', 'expiresIn', 'expiresAt', 'download',
};

const Map<String, String> _urlOptionAliases = {
  ...transformationOptionAliases,
  'resource_type': 'resourceType',
  'expires_in': 'expiresIn',
  'expires_at': 'expiresAt',
};

/// Default candidate widths of `srcset()` and responsive images.
const List<int> defaultSrcsetWidths = [
  320,
  480,
  640,
  768,
  1024,
  1280,
  1600,
  1920,
];

/// What URL building needs. Only signing uses [apiKey] / [apiSecret].
class UrlConfig {
  const UrlConfig({this.mediaUrl, this.cloudName, this.apiKey, this.apiSecret});

  /// Media delivery origin, e.g. `https://media.example.com` (may include a path prefix).
  final String? mediaUrl;

  /// Project cloud name (first path segment). Null when mediaUrl is a verified custom domain.
  final String? cloudName;

  final String? apiKey;

  /// SERVER-SIDE ONLY.
  final String? apiSecret;
}

/// Normalises a type spelling (`image`, `IMAGE`, `images`, …) to an asset category
/// (`IMAGE`, `VIDEO`, `AUDIO`, `DOCUMENT`, `ARCHIVE`). Returns null for null / empty.
String? normalizeCategory(Object? type) {
  if (!isTruthy(type)) return null;
  final t = type.toString();
  final upper = t.toUpperCase();
  if (categoryUrlSegments.containsKey(upper)) return upper;
  final alias = _typeAliases[t.toLowerCase()];
  if (alias == null) {
    throw TransformationException(
      'Unknown resource type "$t" (use image, video, audio, document or archive)',
    );
  }
  return alias;
}

/// Delivery path (starting with `/`), identical to the server's `buildDeliveryPath`.
String buildDeliveryPath({
  String? cloudName,
  String? category,
  required String publicId,
  String? extension,
  String? transformation,
  int? version,
  bool includeType = true,
}) {
  final parts = <String>[];
  if (cloudName != null && cloudName.isNotEmpty) parts.add(cloudName);
  if (category != null && includeType) {
    final segment = categoryUrlSegments[category];
    if (segment != null) parts.add(segment);
  }
  if (transformation != null && transformation.isNotEmpty) {
    parts.add(transformation);
  }
  if (version != null && version != 0) parts.add('v$version');
  final encoded = publicId.split('/').map(Uri.encodeComponent).join('/');
  parts.add(
    extension != null && extension.isNotEmpty ? '$encoded.$extension' : encoded,
  );
  return '/${parts.join('/')}';
}

/// Rewrites snake_case aliases (`resource_type`, `expires_in`, `aspect_ratio`, …) in URL options.
Map<String, Object?> normalizeUrlOptions(Map<String, Object?> options) =>
    normalizeOptionKeys(options, _urlOptionAliases);

/// The transformation part of a URL: `transformation` plus inline options as the last step.
String resolveTransformation(Map<String, Object?> options) {
  final o = normalizeUrlOptions(options);
  final inline = <String, Object?>{};
  for (final e in o.entries) {
    if (urlOnlyKeys.contains(e.key) || e.value == null) continue;
    if (!transformationOptionKeys.contains(e.key)) {
      throw TransformationException('Unknown url option "${e.key}"');
    }
    inline[e.key] = e.value;
  }
  final parts = <String>[];
  final base = buildTransformation(o['transformation']);
  if (base.isNotEmpty) parts.add(base);
  if (inline.isNotEmpty) {
    final step = serializeTransformationStep(inline);
    if (step.isNotEmpty) parts.add(step);
  }
  return parts.join('/');
}

final RegExp _leadingV = RegExp('^v', caseSensitive: false);

int? _parseVersion(Object? version) {
  if (version == null || version == '') return null;
  num? n;
  if (version is num) {
    n = version;
  } else if (version is String) {
    final digits = version.replaceFirst(_leadingV, '').trim();
    n = digits.isEmpty ? 0 : parseNumericString(digits);
  }
  if (n == null || !isIntegral(n) || n < 0) {
    throw TransformationException('version must be a positive integer');
  }
  final v = n.toInt();
  return v == 0 ? null : v;
}

String? _extension(Object? format) {
  if (!isTruthy(format)) return null;
  final f = format.toString().toLowerCase();
  return f == 'jpeg' ? 'jpg' : f;
}

class _PreparedUrl {
  _PreparedUrl(this.base, this.basePath, this.path, this.download);
  final String base;
  final String basePath;
  final String path;
  final bool download;
}

final RegExp _trailingSlashes = RegExp(r'/+$');
final RegExp _leadingSlashes = RegExp('^/+');

_PreparedUrl _prepare(
  UrlConfig config,
  String publicId,
  Map<String, Object?> o,
) {
  final mediaUrl = config.mediaUrl;
  if (mediaUrl == null || mediaUrl.isEmpty) {
    throw ConfigurationException('mediaUrl is required to build delivery URLs');
  }
  if (publicId.isEmpty) throw TransformationException('publicId is required');
  final base = mediaUrl.replaceAll(_trailingSlashes, '');
  final String basePath;
  try {
    basePath = Uri.parse(base).path.replaceAll(_trailingSlashes, '');
  } on FormatException catch (e) {
    throw ConfigurationException('mediaUrl is not a valid URL: ${e.message}');
  }
  final path = buildDeliveryPath(
    cloudName: config.cloudName,
    category: normalizeCategory(o['category'] ?? o['resourceType']),
    publicId: publicId.replaceAll(_leadingSlashes, ''),
    extension: _extension(o['format']),
    transformation: resolveTransformation(o),
    version: _parseVersion(o['version']),
  );
  return _PreparedUrl(base, basePath, path, isTruthy(o['download']));
}

String _assemble(_PreparedUrl p, {int? exp, String? sig, String? key}) {
  final query = <List<String>>[];
  if (exp != null && sig != null) {
    query.add(['exp', '$exp']);
    query.add(['sig', sig]);
    if (key != null && key.isNotEmpty) query.add(['key', key]);
  }
  if (p.download) query.add(['dl', '1']);
  final qs = query
      .map(
        (kv) => '${Uri.encodeComponent(kv[0])}=${Uri.encodeComponent(kv[1])}',
      )
      .join('&');
  return p.base + p.path + (qs.isEmpty ? '' : '?$qs');
}

int _unixSeconds(DateTime t) => t.millisecondsSinceEpoch ~/ 1000;

int _expiry(Map<String, Object?> o, DateTime now) {
  final at = o['expiresAt'];
  if (at != null) {
    if (at is DateTime) return _unixSeconds(at);
    final n = at is num ? at : (at is String ? parseNumericString(at) : null);
    if (n == null) {
      throw TransformationException(
        'expiresAt must be unix seconds or a DateTime',
      );
    }
    return n.floor();
  }
  final inValue = o['expiresIn'];
  int seconds;
  if (inValue == null) {
    seconds = 3600;
  } else if (inValue is Duration) {
    seconds = inValue.inSeconds;
  } else if (inValue is num) {
    seconds = inValue.floor();
  } else {
    throw TransformationException('expiresIn must be seconds or a Duration');
  }
  return _unixSeconds(now) + seconds;
}

/// The exact string covered by a delivery signature: `"<api_key>\n<path>\n<exp>"`, where
/// `<path>` is the URL path as requested from the media origin (including any path prefix of
/// mediaUrl).
String deliverySignaturePayload(String path, int expiresAt, String? apiKey) =>
    '${apiKey ?? ''}\n$path\n$expiresAt';

/// `base64url(HMAC_SHA256(apiSecret, payload))` without padding.
String signDeliveryPayload(String payload, String apiSecret) =>
    toBase64Url(hmacSha256(apiSecret, payload));

({String apiKey, String apiSecret}) _requireSecret(UrlConfig config) {
  final key = config.apiKey;
  final secret = config.apiSecret;
  if (key == null || key.isEmpty || secret == null || secret.isEmpty) {
    throw ConfigurationException(
      'Signed URLs need apiKey and apiSecret (server-side only). In apps, ask your backend for a signed URL.',
    );
  }
  return (apiKey: key, apiSecret: secret);
}

/// Builds a delivery URL.
///
/// [options] keys: `transformation` (string / options map / list), `format` (file extension),
/// `version`, `category` / `resourceType`, `signed`, `expiresIn` (seconds or Duration, default
/// 3600), `expiresAt` (unix seconds or DateTime), `download` (`dl=1`). Any other key is an inline
/// transformation option appended as the last step.
String buildUrl(
  UrlConfig config,
  String publicId,
  Map<String, Object?> options, {
  DateTime? now,
}) {
  final o = normalizeUrlOptions(options);
  final p = _prepare(config, publicId, o);
  if (!isTruthy(o['signed'])) return _assemble(p);
  return _sign(config, p, o, now ?? DateTime.now());
}

/// Builds a signed delivery URL (`?exp=&sig=&key=`). Server-side only: needs the API secret.
String buildSignedUrl(
  UrlConfig config,
  String publicId,
  Map<String, Object?> options, {
  DateTime? now,
}) {
  final o = normalizeUrlOptions(options);
  final p = _prepare(config, publicId, o);
  return _sign(config, p, o, now ?? DateTime.now());
}

String _sign(
  UrlConfig config,
  _PreparedUrl p,
  Map<String, Object?> o,
  DateTime now,
) {
  final creds = _requireSecret(config);
  final exp = _expiry(o, now);
  final payload = deliverySignaturePayload(
    p.basePath + p.path,
    exp,
    creds.apiKey,
  );
  return _assemble(
    p,
    exp: exp,
    sig: signDeliveryPayload(payload, creds.apiSecret),
    key: creds.apiKey,
  );
}

/// Rounds, dedupes, drops non-positive and sorts candidate widths.
List<int> normalizeSrcsetWidths(Iterable<num> widths) {
  final set = <int>{for (final w in widths) roundHalfUp(w)}
    ..removeWhere((w) => w <= 0);
  return set.toList()..sort();
}

/// `srcset` attribute value: `"<url> 320w, <url> 640w, …"`. [options] are URL options plus
/// `widths` (default [defaultSrcsetWidths]).
String buildSrcset(
  UrlConfig config,
  String publicId,
  Map<String, Object?> options, {
  DateTime? now,
}) {
  final o = normalizeUrlOptions(options);
  final rawWidths = o.remove('widths');
  final Iterable<num> widths = rawWidths == null
      ? defaultSrcsetWidths
      : (rawWidths is Iterable
          ? rawWidths.map((w) => w is num ? w : num.parse('$w'))
          : <num>[]);
  return normalizeSrcsetWidths(widths)
      .map(
        (w) => '${buildUrl(config, publicId, withWidth(o, w), now: now)} ${w}w',
      )
      .join(', ');
}

num? _asNumber(Object? v) {
  if (v is num) return v;
  if (v is String) return num.tryParse(v.trim());
  return null;
}

Map<String, Object?> _scaleStep(Map<String, Object?> step, int width) {
  final next = <String, Object?>{...step, 'width': width};
  final w0 = _asNumber(step['width']);
  final h0 = _asNumber(step['height']);
  if (w0 != null && h0 != null && w0 > 1 && h0 > 1) {
    next['height'] = roundHalfUp(h0 * width / w0);
  }
  return next;
}

/// Applies a target width to URL options, the same way in every SDK: the width goes into the
/// last options-map step (inline options first, else a `transformation` map, else the last
/// element of a `transformation` list when it is a map) and a pixel height is scaled
/// proportionally; without such a step a `{width, crop: 'limit'}` step is appended.
Map<String, Object?> withWidth(Map<String, Object?> options, int width) {
  final o = normalizeUrlOptions(options);
  final inlineKeys = [
    for (final e in o.entries)
      if (!urlOnlyKeys.contains(e.key) && e.value != null) e.key,
  ];
  if (inlineKeys.isNotEmpty) {
    final inline = <String, Object?>{for (final k in inlineKeys) k: o[k]};
    return {...o, ..._scaleStep(inline, width)};
  }
  final t = o['transformation'];
  final tMap = optionsMapOf(t);
  if (tMap != null) return {...o, 'transformation': _scaleStep(tMap, width)};
  if (t is List && t.isNotEmpty) {
    final lastMap = optionsMapOf(t.last);
    if (lastMap != null) {
      final chain = <Object?>[...t];
      chain[chain.length - 1] = _scaleStep(lastMap, width);
      return {...o, 'transformation': chain};
    }
  }
  final chain = <Object?>[
    if (t is List) ...t else if (t != null && t != '') t,
    <String, Object?>{'width': width, 'crop': 'limit'},
  ];
  return {...o, 'transformation': chain};
}
