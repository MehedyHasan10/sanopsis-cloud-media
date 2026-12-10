/// Server-side signing helpers. API secrets must never be shipped to browsers or mobile apps:
/// sign on your backend and hand the signed fields (or an upload token) to the client.
library;

import 'dart:convert';

import 'crypto_utils.dart';
import 'errors.dart';
import 'models.dart';
import 'numbers.dart';

const Set<String> _excludedSignatureFields = {'file', 'signature', 'api_key'};

String _scalarString(Object? v) {
  if (v is num) return jsNumberToString(v);
  return '$v';
}

/// Converts a form value to the exact string that is sent: lists → comma list, booleans →
/// `true` / `false`, numbers as decimals (`2.0` → `2`). Returns null for null.
String? formValue(Object? value) {
  if (value == null) return null;
  if (value is Iterable) return value.map(_scalarString).join(',');
  return _scalarString(value);
}

/// Canonical string covered by a signed-upload signature: all fields except `file`, `api_key`,
/// `signature` (and empty values), sorted by key (UTF-16 code unit order), joined as
/// `k1=v1&k2=v2`.
String uploadSignaturePayload(Map<String, Object?> params) {
  final flat = <String, String>{};
  for (final e in params.entries) {
    final v = formValue(e.value);
    if (v != null &&
        v.isNotEmpty &&
        !_excludedSignatureFields.contains(e.key)) {
      flat[e.key] = v;
    }
  }
  final keys = flat.keys.toList()..sort();
  return keys.map((k) => '$k=${flat[k]}').join('&');
}

/// Returns the form fields for a Cloudinary-style signed upload: the non-empty [params] as
/// strings plus `api_key`, `timestamp` and
/// `signature = hex(HMAC_SHA256(apiSecret, "k1=v1&k2=v2…"))`.
///
/// `timestamp` is [timestamp], else `params['timestamp']`, else now (unix seconds).
/// SERVER-SIDE ONLY.
Map<String, String> signUploadParams(
  Map<String, Object?> params, {
  required String? apiKey,
  required String? apiSecret,
  int? timestamp,
  DateTime? now,
}) {
  if (apiKey == null ||
      apiKey.isEmpty ||
      apiSecret == null ||
      apiSecret.isEmpty) {
    throw ConfigurationException(
      'signUploadParams needs apiKey and apiSecret (server-side only)',
    );
  }
  final fields = <String, String>{};
  for (final e in params.entries) {
    final s = formValue(e.value);
    if (s != null &&
        s.isNotEmpty &&
        !_excludedSignatureFields.contains(e.key)) {
      fields[e.key] = s;
    }
  }
  int ts;
  if (timestamp != null) {
    ts = timestamp;
  } else if (fields['timestamp'] != null) {
    final n = parseNumericString(fields['timestamp']!);
    if (n == null) {
      throw ArgumentError.value(
        fields['timestamp'],
        'timestamp',
        'must be unix seconds',
      );
    }
    ts = n.floor();
  } else {
    ts = (now ?? DateTime.now()).millisecondsSinceEpoch ~/ 1000;
  }
  fields['timestamp'] = '$ts';
  final signature = hmacSha256Hex(apiSecret, uploadSignaturePayload(fields));
  return {
    ...fields,
    'api_key': apiKey,
    'timestamp': '$ts',
    'signature': signature,
  };
}

// -------------------------------------------------------------------------------------------
// Webhooks
// -------------------------------------------------------------------------------------------

/// Header carrying webhook signatures.
const String webhookSignatureHeader = 'X-CloudMedia-Signature';

/// Default maximum age (and clock skew) of a webhook delivery.
const Duration defaultWebhookTolerance = Duration(seconds: 300);

/// Parsed `X-CloudMedia-Signature` header.
class WebhookSignature {
  const WebhookSignature(this.timestamp, this.signatures);

  /// `t=` (unix seconds).
  final int timestamp;

  /// `v1=` values (lower-case hex).
  final List<String> signatures;
}

final RegExp _timestampPattern = RegExp(r'^\d{1,12}$');
final RegExp _v1Pattern = RegExp(r'^[0-9a-fA-F]{64}$');

/// Parses `t=<unix>,v1=<hex>[,v1=<hex>…]`. Returns null when malformed (no `t` or no `v1`).
WebhookSignature? parseWebhookSignatureHeader(String? header) {
  if (header == null || header.isEmpty) return null;
  int? timestamp;
  final signatures = <String>[];
  for (final part in header.split(',')) {
    final i = part.indexOf('=');
    if (i <= 0) continue;
    final key = part.substring(0, i).trim();
    final value = part.substring(i + 1).trim();
    if (key == 't' && _timestampPattern.hasMatch(value)) {
      timestamp = int.parse(value);
    } else if (key == 'v1' && _v1Pattern.hasMatch(value)) {
      signatures.add(value.toLowerCase());
    }
  }
  if (timestamp == null || signatures.isEmpty) return null;
  return WebhookSignature(timestamp, signatures);
}

List<int> _bodyBytes(Object rawBody) {
  if (rawBody is String) return utf8.encode(rawBody);
  if (rawBody is List<int>) return rawBody;
  throw ArgumentError.value(
    rawBody,
    'rawBody',
    'must be the raw request body as a String or bytes',
  );
}

List<int> _webhookPayload(int timestamp, Object rawBody) => [
      ...utf8.encode('$timestamp.'),
      ..._bodyBytes(rawBody),
    ];

/// Verifies `X-CloudMedia-Signature: t=<unix>,v1=<hex>` where
/// `v1 = hex(HMAC_SHA256(secret, "<t>.<rawBody>"))`. Pass the raw request body exactly as
/// received (String or bytes), never re-serialised JSON. Throws [WebhookSignatureException]
/// when invalid.
void assertValidWebhook(
  Object rawBody,
  String? header,
  String secret, {
  Duration tolerance = defaultWebhookTolerance,
  DateTime? now,
}) {
  if (secret.isEmpty) {
    throw ConfigurationException('Webhook secret is required');
  }
  final parsed = parseWebhookSignatureHeader(header);
  if (parsed == null) {
    throw WebhookSignatureException(
      'Missing or malformed $webhookSignatureHeader header',
    );
  }
  final nowSeconds = (now ?? DateTime.now()).millisecondsSinceEpoch ~/ 1000;
  if ((nowSeconds - parsed.timestamp).abs() > tolerance.inSeconds) {
    throw WebhookSignatureException(
      'Webhook timestamp is outside the tolerance window',
    );
  }
  final expected = hmacSha256Hex(
    secret,
    _webhookPayload(parsed.timestamp, rawBody),
  );
  var ok = false;
  for (final sig in parsed.signatures) {
    ok = constantTimeEquals(expected, sig) || ok;
  }
  if (!ok) throw WebhookSignatureException('Webhook signature does not match');
}

/// Boolean variant of [assertValidWebhook].
bool verifyWebhookSignature(
  Object rawBody,
  String? header,
  String secret, {
  Duration tolerance = defaultWebhookTolerance,
  DateTime? now,
}) {
  try {
    assertValidWebhook(rawBody, header, secret, tolerance: tolerance, now: now);
    return true;
  } on WebhookSignatureException {
    return false;
  }
}

/// Verifies the signature and parses the JSON event. Throws [WebhookSignatureException] when
/// the signature is invalid or the body is not a JSON object.
WebhookEvent constructWebhookEvent(
  Object rawBody,
  String? header,
  String secret, {
  Duration tolerance = defaultWebhookTolerance,
  DateTime? now,
}) {
  assertValidWebhook(rawBody, header, secret, tolerance: tolerance, now: now);
  final text = rawBody is String
      ? rawBody
      : utf8.decode(_bodyBytes(rawBody), allowMalformed: true);
  Object? decoded;
  try {
    decoded = jsonDecode(text);
  } on FormatException catch (e) {
    throw WebhookSignatureException('Webhook body is not valid JSON', cause: e);
  }
  if (decoded is! Map) {
    throw WebhookSignatureException('Webhook body is not a JSON object');
  }
  return WebhookEvent.fromJson(decoded);
}

/// Builds a signature header value (useful to test your webhook endpoint).
String signWebhookPayload(Object rawBody, String secret, {int? timestamp}) {
  final t = timestamp ?? DateTime.now().millisecondsSinceEpoch ~/ 1000;
  return 't=$t,v1=${hmacSha256Hex(secret, _webhookPayload(t, rawBody))}';
}
