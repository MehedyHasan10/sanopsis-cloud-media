/// HMAC / hashing helpers (package:crypto, synchronous, every platform).
library;

import 'dart:convert';

import 'package:crypto/crypto.dart';

/// HMAC-SHA256 of [data] (a `String`, encoded as UTF-8, or bytes) keyed with UTF-8 [key].
List<int> hmacSha256(String key, Object data) {
  final bytes = data is String ? utf8.encode(data) : data as List<int>;
  return Hmac(sha256, utf8.encode(key)).convert(bytes).bytes;
}

/// Lower-case hex HMAC-SHA256.
String hmacSha256Hex(String key, Object data) => toHex(hmacSha256(key, data));

/// Lower-case hex SHA-256 of [bytes].
String sha256Hex(List<int> bytes) => sha256.convert(bytes).toString();

/// Lower-case hex encoding.
String toHex(List<int> bytes) {
  const digits = '0123456789abcdef';
  final b = StringBuffer();
  for (final byte in bytes) {
    b
      ..write(digits[(byte >> 4) & 0x0f])
      ..write(digits[byte & 0x0f]);
  }
  return b.toString();
}

/// base64url without `=` padding.
String toBase64Url(List<int> bytes) =>
    base64Url.encode(bytes).replaceAll('=', '');

/// `Basic` credentials value.
String basicAuth(String user, String password) =>
    'Basic ${base64.encode(utf8.encode('$user:$password'))}';

/// Constant-time comparison of two strings (only the length leaks).
bool constantTimeEquals(String a, String b) {
  final x = utf8.encode(a);
  final y = utf8.encode(b);
  if (x.length != y.length) return false;
  var diff = 0;
  for (var i = 0; i < x.length; i++) {
    diff |= x[i] ^ y[i];
  }
  return diff == 0;
}
