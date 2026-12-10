/// Transformation building.
///
/// ```
/// transformation := step ("/" step)*
/// step           := param ("," param)*
/// param          := key "_" value
/// ```
///
/// Option maps (`{'width': 500, 'crop': 'fill'}`) are serialised in the canonical parameter order
/// used by the delivery service as its derivative cache key, identical to every other CloudMedia
/// SDK (see sdks/test-vectors.json). Raw strings are passed through unchanged.
library;

import 'errors.dart';
import 'numbers.dart';

/// Option keys accepted in a transformation step (camelCase).
const Set<String> transformationOptionKeys = {
  'width',
  'height',
  'crop',
  'gravity',
  'x',
  'y',
  'aspectRatio',
  'quality',
  'format',
  'radius',
  'angle', //
  'effect',
  'effects',
  'background',
  'border',
  'watermark',
  'overlay',
  'text',
  'dpr',
  'named',
  'flags', //
  'page',
  'startOffset',
  'endOffset',
  'duration',
  'videoCodec',
  'audioCodec',
  'bitrate',
  'fps',
  'streamingProfile',
};

/// snake_case aliases accepted for multi-word option keys.
const Map<String, String> transformationOptionAliases = {
  'aspect_ratio': 'aspectRatio',
  'start_offset': 'startOffset',
  'end_offset': 'endOffset',
  'video_codec': 'videoCodec',
  'audio_codec': 'audioCodec',
  'streaming_profile': 'streamingProfile',
};

const Map<String, String> _namedColors = {
  'white': '#ffffff',
  'black': '#000000',
  'transparent': '#00000000',
  'red': '#ff0000',
  'green': '#008000',
  'blue': '#0000ff',
  'gray': '#808080',
  'grey': '#808080',
  'yellow': '#ffff00',
  'orange': '#ffa500',
  'purple': '#800080',
  'pink': '#ffc0cb',
  'indigo': '#4f46e5',
};

/// Effect name → maximum value (0 = takes no value).
const Map<String, int> _effectMax = {
  'grayscale': 0,
  'sepia': 100,
  'blur': 2000,
  'sharpen': 2000,
  'brightness': 100,
  'contrast': 100,
  'saturation': 100,
  'hue': 360,
  'negate': 0,
  'pixelate': 200,
  'trim': 100,
};

/// Effect name → default value used when none is given (null = no value).
const Map<String, int?> _effectDefaults = {
  'grayscale': null,
  'sepia': 80,
  'blur': 100,
  'sharpen': 100,
  'brightness': 20,
  'contrast': 20,
  'saturation': 20,
  'hue': 90,
  'negate': null,
  'pixelate': 10,
  'trim': 10,
};

/// Static entry points and constants for transformations.
///
/// ```dart
/// Transformation.build({'width': 500, 'height': 300, 'crop': 'fill', 'quality': 'auto'});
/// // "w_500,h_300,c_fill,q_auto"
/// Transformation.build([{'width': 800}, 'e_grayscale']); // "w_800/e_grayscale"
/// Transformation.build(const TransformationOptions(width: 400, crop: 'fit')); // "w_400,c_fit"
/// ```
abstract final class Transformation {
  /// `g_` values.
  static const List<String> gravities = [
    'auto', 'entropy', 'center', 'north', 'south', 'east', 'west', //
    'north_east', 'north_west', 'south_east', 'south_west',
  ];

  /// `c_` values.
  static const List<String> cropModes = [
    'fill',
    'fit',
    'limit',
    'pad',
    'scale',
    'crop',
    'thumb',
  ];

  /// `e_` effect names with their default value (null: the effect takes no value).
  static const Map<String, int?> effectDefaults = _effectDefaults;

  /// `fl_` flags.
  static const List<String> flags = [
    'attachment',
    'keep_metadata',
    'progressive',
    'lossless',
    'animated',
    'no_enlarge',
  ];

  /// `vc_` values.
  static const List<String> videoCodecs = ['h264', 'h265', 'vp9', 'av1'];

  /// `ac_` values.
  static const List<String> audioCodecs = ['aac', 'opus', 'mp3', 'none'];

  /// Builds a transformation string from a raw string, one options map (or
  /// [TransformationOptions]), or a list mixing both (joined with `/`).
  /// Throws [TransformationException] on invalid options.
  static String build(Object? input) => buildTransformation(input);

  /// Normalises a color (`white`, `#fff`, `rgb:ff0000`, `ff000080`) to `#rrggbb[aa]`.
  static String parseColor(String raw, {String key = 'color'}) =>
      parseTransformationColor(key, raw);
}

/// Typed transformation options (an alternative to option maps with IDE completion).
///
/// Nested values (`border`, `watermark`, `overlay`, `text`, `effect`) accept the same shapes as
/// option maps: a string shorthand or a `Map<String, Object?>`.
class TransformationOptions {
  const TransformationOptions({
    this.width,
    this.height,
    this.crop,
    this.gravity,
    this.x,
    this.y,
    this.aspectRatio,
    this.quality,
    this.format,
    this.radius,
    this.angle,
    this.effect,
    this.effects,
    this.background,
    this.border,
    this.watermark,
    this.overlay,
    this.text,
    this.dpr,
    this.named,
    this.flags,
    this.page,
    this.startOffset,
    this.endOffset,
    this.duration,
    this.videoCodec,
    this.audioCodec,
    this.bitrate,
    this.fps,
    this.streamingProfile,
  });

  /// `w_`: pixels (1-8192) or a 0-1 fraction (num or numeric string).
  final Object? width;

  /// `h_`: pixels (1-8192) or a 0-1 fraction (num or numeric string).
  final Object? height;

  /// `c_`: fill, fit, limit, pad, scale, crop, thumb.
  final String? crop;

  /// `g_`: auto, entropy, center, north, south_east, …
  final String? gravity;

  /// `x_` (with crop `crop`).
  final num? x;

  /// `y_` (with crop `crop`).
  final num? y;

  /// `ar_`: `'16:9'` or a number like `1.5`.
  final Object? aspectRatio;

  /// `q_`: 1-100 or `'auto'`.
  final Object? quality;

  /// `f_`: auto, webp, avif, jpg, png, gif, tiff, mp4, …
  final String? format;

  /// `r_`: pixels or `'max'`.
  final Object? radius;

  /// `a_`: degrees, `'auto'`, `'hflip'`, `'vflip'`.
  final Object? angle;

  /// `e_`: `'blur'`, `'blur:300'` or `{'name': 'blur', 'value': 300}`.
  final Object? effect;

  /// `e_`: several effects (joined with `.`).
  final List<Object>? effects;

  /// `bg_`: hex (`#ff0000`, `rgb:ff0000`, `ff0000`, `f00`) or a color name.
  final String? background;

  /// `bo_`: `'4_rgb:000000'` or `{'width': 4, 'color': 'black'}`.
  final Object? border;

  /// `wm_`: public id or `{'publicId', 'gravity', 'opacity', 'scale'}`.
  final Object? watermark;

  /// `l_`: public id or `{'publicId', 'width', 'gravity', 'x', 'y', 'opacity'}`.
  final Object? overlay;

  /// `tx_`: text or `{'text', 'size', 'color', 'gravity', 'font', 'x', 'y'}`.
  final Object? text;

  /// `dpr_`: 1-4 or `'auto'`.
  final Object? dpr;

  /// `t_`: named transformation; must be the only option of its step.
  final String? named;

  /// `fl_`: one flag (`String`, `.`-separated) or a list.
  final Object? flags;

  /// `pg_`: document page.
  final num? page;

  /// `so_`: start offset in seconds.
  final num? startOffset;

  /// `eo_`: end offset in seconds.
  final num? endOffset;

  /// `du_`: duration in seconds.
  final num? duration;

  /// `vc_`: h264, h265, vp9, av1.
  final String? videoCodec;

  /// `ac_`: aac, opus, mp3, none.
  final String? audioCodec;

  /// `br_`: bits per second or `'800k'` / `'2m'`.
  final Object? bitrate;

  /// `fps_`
  final num? fps;

  /// `sp_`: streaming profile name.
  final String? streamingProfile;

  /// The equivalent option map (only non-null values).
  Map<String, Object?> toMap() {
    final m = <String, Object?>{
      'width': width,
      'height': height,
      'crop': crop,
      'gravity': gravity,
      'x': x,
      'y': y,
      'aspectRatio': aspectRatio,
      'quality': quality,
      'format': format,
      'radius': radius,
      'angle': angle,
      'effect': effect,
      'effects': effects,
      'background': background,
      'border': border,
      'watermark': watermark,
      'overlay': overlay,
      'text': text,
      'dpr': dpr,
      'named': named,
      'flags': flags,
      'page': page,
      'startOffset': startOffset,
      'endOffset': endOffset,
      'duration': duration,
      'videoCodec': videoCodec,
      'audioCodec': audioCodec,
      'bitrate': bitrate,
      'fps': fps,
      'streamingProfile': streamingProfile,
    };
    m.removeWhere((_, v) => v == null);
    return m;
  }

  @override
  String toString() => 'TransformationOptions(${toMap()})';
}

// -------------------------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------------------------

/// JavaScript truthiness for the option values the serializer checks with `if (value)`.
bool isTruthy(Object? v) {
  if (v == null || v == false) return false;
  if (v is String) return v.isNotEmpty;
  if (v is num) return v != 0 && !v.isNaN;
  return true;
}

/// Returns the option map for a step input (`Map` or [TransformationOptions]), or null.
Map<String, Object?>? optionsMapOf(Object? input) {
  if (input is TransformationOptions) return input.toMap();
  if (input is Map) {
    return <String, Object?>{
      for (final e in input.entries) e.key.toString(): e.value,
    };
  }
  return null;
}

/// Rewrites alias keys (snake_case) to their canonical names. Throws when both spellings are
/// given with non-null values.
Map<String, Object?> normalizeOptionKeys(
  Map<String, Object?> input,
  Map<String, String> aliases,
) {
  final out = <String, Object?>{};
  for (final e in input.entries) {
    final key = aliases[e.key] ?? e.key;
    if (e.value == null) {
      out.putIfAbsent(key, () => null);
      continue;
    }
    if (out[key] != null) {
      throw TransformationException(
        'Option "$key" is given twice (camelCase and snake_case)',
      );
    }
    out[key] = e.value;
  }
  return out;
}

final RegExp _edgeSlashes = RegExp(r'^/+|/+$');

String _trimSlashes(String s) => s.replaceAll(_edgeSlashes, '');

final RegExp _hex3 = RegExp(r'^[0-9a-f]{3}$');
final RegExp _hex6or8 = RegExp(r'^[0-9a-f]{6}([0-9a-f]{2})?$');
final RegExp _rgbPrefix = RegExp(r'^rgb:', caseSensitive: false);

/// Normalises a color to `#rrggbb[aa]`. Throws [TransformationException] when invalid.
String parseTransformationColor(String key, Object? raw) {
  if (raw == null) {
    throw TransformationException(
      '$key must be a hex color (rgb:rrggbb) or a color name',
    );
  }
  final s = raw.toString();
  final named = _namedColors[s.toLowerCase()];
  if (named != null) return named;
  final hex = s
      .replaceFirst(_rgbPrefix, '')
      .replaceFirst(RegExp('^#'), '')
      .toLowerCase();
  if (_hex3.hasMatch(hex)) return '#${hex.split('').map((c) => '$c$c').join()}';
  if (_hex6or8.hasMatch(hex)) return '#$hex';
  throw TransformationException(
    '$key must be a hex color (rgb:rrggbb) or a color name',
  );
}

String _serializeColor(String color) =>
    'rgb:${color.replaceFirst(RegExp('^#'), '')}';

String _serializeBitrate(num value) {
  if (value % 1000000 == 0) return '${jsNumberToString(value / 1000000)}m';
  if (value % 1000 == 0) return '${jsNumberToString(value / 1000)}k';
  return jsNumberToString(value);
}

num _toNumber(String key, Object? value) {
  num? n;
  if (value is num) {
    n = value;
  } else if (value is String) {
    n = parseNumericString(value);
  }
  if (n == null || !n.isFinite) {
    throw TransformationException('$key must be a number');
  }
  return n;
}

num? _optNumber(String key, Object? value) =>
    value == null ? null : _toNumber(key, value);

final RegExp _ratio = RegExp(r'^(\d{1,4}):(\d{1,4})$');

num _parseAspectRatio(Object value) {
  if (value is String) {
    final m = _ratio.firstMatch(value.trim());
    if (m != null) {
      final ratio = int.parse(m.group(1)!) / int.parse(m.group(2)!);
      if (!ratio.isFinite || ratio <= 0) {
        throw TransformationException('aspectRatio is out of range');
      }
      return ratio;
    }
  }
  final n = _toNumber('aspectRatio', value);
  if (n <= 0) throw TransformationException('aspectRatio must be positive');
  return n;
}

class _Effect {
  const _Effect(this.name, this.value);
  final String name;
  final num? value;
}

_Effect _parseEffect(Object? input) {
  String name;
  num? value;
  if (input is String) {
    final i = input.indexOf(':');
    name = i == -1 ? input : input.substring(0, i);
    final rest = i == -1 ? '' : input.substring(i + 1);
    value = rest.isEmpty ? null : _toNumber('effect $name', rest);
  } else if (input is Map) {
    name = '${input['name']}';
    value = _optNumber('effect $name', input['value']);
  } else {
    throw TransformationException(
      "effect must be a string or {'name': …, 'value': …}",
    );
  }
  if (!_effectMax.containsKey(name)) {
    throw TransformationException(
      'Unknown effect "$name". Supported: ${_effectMax.keys.join(', ')}',
    );
  }
  if (value == null) return _Effect(name, _effectDefaults[name]);
  if (_effectMax[name] == 0) {
    throw TransformationException('Effect "$name" takes no value');
  }
  return _Effect(name, value);
}

final RegExp _bitratePattern = RegExp(
  r'^(\d{1,9})([km]?)$',
  caseSensitive: false,
);

num _parseBitrate(Object value) {
  if (value is num) return value;
  if (value is String) {
    final m = _bitratePattern.firstMatch(value.trim());
    if (m != null) {
      final unit = (m.group(2) ?? '').toLowerCase();
      return int.parse(m.group(1)!) *
          (unit == 'm' ? 1000000 : (unit == 'k' ? 1000 : 1));
    }
  }
  throw TransformationException(
    'bitrate must be a number or look like 800k / 2m',
  );
}

class _Layer {
  _Layer(this.publicId);
  final String publicId;
  Object? gravity;
  num? width;
  num? x;
  num? y;
  num? opacity;
  num? scale;
}

class _Text {
  _Text(this.text);
  final String text;
  num? size;
  String? color;
  Object? gravity;
  Object? font;
  num? x;
  num? y;
}

/// Normalised step (identical to `TransformStep` in the shared package).
class _Step {
  String? named;
  num? width;
  num? height;
  num? aspectRatio;
  Object? crop;
  Object? gravity;
  num? x;
  num? y;
  num? page;
  num? startOffset;
  num? endOffset;
  num? duration;
  Object? angle;
  Object? radius;
  List<_Effect>? effects;
  String? background;
  num? borderWidth;
  String? borderColor;
  _Layer? watermark;
  _Layer? overlay;
  _Text? text;
  Object? videoCodec;
  Object? audioCodec;
  num? bitrate;
  num? fps;
  Object? streamingProfile;
  Object? dpr;
  Object? quality;
  String? format;
  List<String>? flags;
}

Map<String, Object?>? _nestedMap(Object? value) {
  if (value is! Map) return null;
  final m = <String, Object?>{
    for (final e in value.entries) e.key.toString(): e.value,
  };
  if (m['publicId'] == null && m['public_id'] != null) {
    m['publicId'] = m['public_id'];
  }
  return m;
}

/// Converts friendly options into a normalised step. Throws [TransformationException].
_Step _toStep(Map<String, Object?> input) {
  final o = normalizeOptionKeys(input, transformationOptionAliases);
  final keys = [
    for (final e in o.entries)
      if (e.value != null) e.key,
  ];
  for (final key in keys) {
    if (!transformationOptionKeys.contains(key)) {
      throw TransformationException('Unknown transformation option "$key"');
    }
  }
  final step = _Step();
  if (o['named'] != null) {
    if (keys.length > 1) {
      throw TransformationException(
        'named (t_) must be the only option in its step',
      );
    }
    return step..named = o['named'].toString();
  }
  step.width = _optNumber('width', o['width']);
  step.height = _optNumber('height', o['height']);
  final ar = o['aspectRatio'];
  if (ar != null) step.aspectRatio = _parseAspectRatio(ar);
  step.crop = o['crop'];
  step.gravity = o['gravity'];
  step.x = _optNumber('x', o['x']);
  step.y = _optNumber('y', o['y']);
  step.page = _optNumber('page', o['page']);
  step.startOffset = _optNumber('startOffset', o['startOffset']);
  step.endOffset = _optNumber('endOffset', o['endOffset']);
  step.duration = _optNumber('duration', o['duration']);
  final angle = o['angle'];
  if (angle != null) {
    step.angle = angle == 'auto' || angle == 'hflip' || angle == 'vflip'
        ? angle
        : _toNumber('angle', angle);
  }
  final radius = o['radius'];
  if (radius != null) {
    step.radius = radius == 'max' ? 'max' : _toNumber('radius', radius);
  }

  final effectInputs = <Object?>[];
  if (o['effect'] != null) effectInputs.add(o['effect']);
  final effects = o['effects'];
  if (effects is Iterable) {
    effectInputs.addAll(effects);
  } else if (effects != null) {
    effectInputs.add(effects);
  }
  if (effectInputs.isNotEmpty) {
    final parsed = effectInputs.map(_parseEffect).toList();
    if (parsed.map((e) => e.name).toSet().length != parsed.length) {
      throw TransformationException('Duplicate effect in one step');
    }
    step.effects = parsed;
  }

  if (isTruthy(o['background'])) {
    step.background = parseTransformationColor('background', o['background']);
  }

  final border = o['border'];
  if (isTruthy(border)) {
    if (border is String) {
      final i = border.indexOf('_');
      if (i <= 0) {
        throw TransformationException(
          "border must look like '4_rgb:000000' or {'width': …, 'color': …}",
        );
      }
      step.borderWidth = _toNumber('border', border.substring(0, i));
      step.borderColor = parseTransformationColor(
        'border',
        border.substring(i + 1),
      );
    } else if (border is Map) {
      step.borderWidth = _toNumber('border.width', border['width']);
      step.borderColor = parseTransformationColor('border', border['color']);
    } else {
      throw TransformationException(
        "border must look like '4_rgb:000000' or {'width': …, 'color': …}",
      );
    }
  }

  final watermark = o['watermark'];
  if (isTruthy(watermark)) {
    final w = watermark is String
        ? <String, Object?>{'publicId': watermark}
        : _nestedMap(watermark);
    if (w == null || !isTruthy(w['publicId'])) {
      throw TransformationException('watermark.publicId is required');
    }
    step.watermark = _Layer(w['publicId'].toString())
      ..gravity = w['gravity']
      ..opacity = _optNumber('watermark.opacity', w['opacity'])
      ..scale = _optNumber('watermark.scale', w['scale']);
  }

  final overlay = o['overlay'];
  if (isTruthy(overlay)) {
    final l = overlay is String
        ? <String, Object?>{'publicId': overlay}
        : _nestedMap(overlay);
    if (l == null || !isTruthy(l['publicId'])) {
      throw TransformationException('overlay.publicId is required');
    }
    step.overlay = _Layer(l['publicId'].toString())
      ..width = _optNumber('overlay.width', l['width'])
      ..gravity = l['gravity']
      ..x = _optNumber('overlay.x', l['x'])
      ..y = _optNumber('overlay.y', l['y'])
      ..opacity = _optNumber('overlay.opacity', l['opacity']);
  }

  final text = o['text'];
  if (text != null) {
    final t =
        text is String ? <String, Object?>{'text': text} : _nestedMap(text);
    if (t == null || !isTruthy(t['text'])) {
      throw TransformationException('text.text is required');
    }
    step.text = _Text(t['text'].toString())
      ..size = _optNumber('text.size', t['size'])
      ..color = isTruthy(t['color'])
          ? parseTransformationColor('text.color', t['color'])
          : null
      ..gravity = t['gravity']
      ..font = t['font']
      ..x = _optNumber('text.x', t['x'])
      ..y = _optNumber('text.y', t['y']);
  }

  step.videoCodec = o['videoCodec'];
  step.audioCodec = o['audioCodec'];
  final bitrate = o['bitrate'];
  if (bitrate != null) step.bitrate = _parseBitrate(bitrate);
  step.fps = _optNumber('fps', o['fps']);
  step.streamingProfile = o['streamingProfile'];
  final dpr = o['dpr'];
  if (dpr != null) step.dpr = dpr == 'auto' ? 'auto' : _toNumber('dpr', dpr);
  final quality = o['quality'];
  if (quality != null) {
    step.quality = quality == 'auto' ? 'auto' : _toNumber('quality', quality);
  }
  final format = o['format'];
  if (isTruthy(format)) {
    final f = format.toString().toLowerCase();
    step.format = f == 'jpeg' ? 'jpg' : f;
  }
  final flags = o['flags'];
  if (flags != null) {
    final list =
        (flags is Iterable ? flags.map((f) => '$f') : '$flags'.split('.'))
            .where((f) => f.isNotEmpty);
    step.flags = list.toSet().toList()..sort();
  }
  return step;
}

/// Emits a step with keys in the fixed canonical order (identical to the server's serializer).
String _serializeStep(_Step step) {
  final named = step.named;
  if (named != null && named.isNotEmpty) return 't_$named';
  final out = <String>[];
  void push(String key, Object? value) {
    if (value == null) return;
    if (value is String && value.isEmpty) return;
    out.add('${key}_${value is num ? formatNumber(value) : value.toString()}');
  }

  push('w', step.width);
  push('h', step.height);
  push('ar', step.aspectRatio);
  push('c', step.crop);
  push('g', step.gravity);
  push('x', step.x);
  push('y', step.y);
  push('pg', step.page);
  push('so', step.startOffset);
  push('eo', step.endOffset);
  push('du', step.duration);
  push('a', step.angle);
  push('r', step.radius);
  final effects = step.effects;
  if (effects != null && effects.isNotEmpty) {
    push(
      'e',
      effects
          .map(
            (e) => e.value == null
                ? e.name
                : '${e.name}:${jsNumberToString(e.value!)}',
          )
          .join('.'),
    );
  }
  final background = step.background;
  if (background != null && background.isNotEmpty) {
    push('bg', _serializeColor(background));
  }
  final borderWidth = step.borderWidth;
  final borderColor = step.borderColor;
  if (borderWidth != null && borderColor != null) {
    push(
      'bo',
      '${jsNumberToString(borderWidth)}_${_serializeColor(borderColor)}',
    );
  }
  final wm = step.watermark;
  if (wm != null) {
    push('wm', wm.publicId.replaceAll('/', ':'));
    push('wmg', wm.gravity);
    push('wmo', wm.opacity);
    push('wms', wm.scale);
  }
  final l = step.overlay;
  if (l != null) {
    push('l', l.publicId.replaceAll('/', ':'));
    push('lw', l.width);
    push('lg', l.gravity);
    push('lx', l.x);
    push('ly', l.y);
    push('lo', l.opacity);
  }
  final t = step.text;
  if (t != null) {
    push('tx', Uri.encodeComponent(t.text));
    push('txs', t.size);
    final color = t.color;
    if (color != null && color.isNotEmpty) push('txc', _serializeColor(color));
    push('txg', t.gravity);
    if (isTruthy(t.font)) push('txf', Uri.encodeComponent(t.font.toString()));
    push('txx', t.x);
    push('txy', t.y);
  }
  push('vc', step.videoCodec);
  push('ac', step.audioCodec);
  final bitrate = step.bitrate;
  if (bitrate != null) push('br', _serializeBitrate(bitrate));
  push('fps', step.fps);
  push('sp', step.streamingProfile);
  push('dpr', step.dpr);
  push('q', step.quality);
  push('f', step.format);
  final flags = step.flags;
  if (flags != null && flags.isNotEmpty) {
    push('fl', ([...flags]..sort()).join('.'));
  }
  return out.join(',');
}

/// Serialises one options step (`Map` or [TransformationOptions]) in canonical order.
String serializeTransformationStep(Object? options) {
  final map = optionsMapOf(options);
  if (map == null) {
    throw TransformationException('Transformation options must be a map');
  }
  return _serializeStep(_toStep(map));
}

/// Builds a transformation string from a raw string, an options map /
/// [TransformationOptions], or a list mixing both. Returns `''` for null.
String buildTransformation(Object? input) {
  if (input == null) return '';
  if (input is String) return _trimSlashes(input);
  final steps = input is Iterable && input is! Map ? input : <Object?>[input];
  final out = <String>[];
  for (final step in steps) {
    final s =
        step is String ? _trimSlashes(step) : serializeTransformationStep(step);
    if (s.isNotEmpty) out.add(s);
  }
  return out.join('/');
}
