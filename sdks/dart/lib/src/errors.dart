/// Exception hierarchy. Every exception thrown by the SDK is a [CloudMediaException].
///
/// ```
/// CloudMediaException
/// ├── CloudMediaApiException          (any non-2xx answer)
/// │   ├── ValidationException         400 / 422
/// │   ├── AuthenticationException     401
/// │   ├── PermissionDeniedException   403
/// │   ├── NotFoundException           404
/// │   ├── ConflictException           409
/// │   ├── PayloadTooLargeException    413
/// │   ├── RateLimitException          429 (retryAfter)
/// │   └── ServerException             5xx
/// ├── ConnectionException             no response (DNS/TCP/TLS)
/// │   └── TimeoutException            request (or job wait) timed out
/// ├── TransformationException         invalid transformation / URL options (local)
/// ├── WebhookSignatureException       missing, malformed, expired or wrong signature
/// └── ConfigurationException          missing credentials, mediaUrl, …
/// ```
///
/// Note: [TimeoutException] shares its name with `dart:async`'s `TimeoutException`. If you
/// import both libraries, hide one (`import 'dart:async' hide TimeoutException;`) or use the
/// [CloudMediaTimeoutException] alias.
library;

import 'numbers.dart';

/// Base class of every exception thrown by the SDK.
class CloudMediaException implements Exception {
  CloudMediaException(
    this.message, {
    this.statusCode = 0,
    this.requestId,
    this.details,
    this.cause,
  });

  /// Human readable message (the `message` of the API error envelope when there is one).
  final String message;

  /// HTTP status code, or 0 when no response was received (network error, timeout, local
  /// validation).
  final int statusCode;

  /// Request id from the error envelope or the `X-Request-Id` response header.
  final String? requestId;

  /// Machine-readable details from the error envelope (validation messages,
  /// `retryAfterSeconds`, …).
  final Object? details;

  /// Underlying error, when this exception wraps another one.
  final Object? cause;

  /// Class name used by [toString].
  String get kind => 'CloudMediaException';

  @override
  String toString() {
    final b = StringBuffer(kind);
    if (statusCode != 0) b.write('($statusCode)');
    b.write(': $message');
    if (requestId != null) b.write(' [requestId: $requestId]');
    return b.toString();
  }
}

/// The API answered with a non-2xx status.
class CloudMediaApiException extends CloudMediaException {
  CloudMediaApiException(
    super.message, {
    super.statusCode = 0,
    String? error,
    super.requestId,
    super.details,
    Map<String, String>? headers,
    this.body,
  })  : error = error ?? '',
        headers = headers ?? const <String, String>{};

  /// Reason phrase from the envelope (`"Not Found"`, …).
  final String error;

  /// Response headers (lower-case names).
  final Map<String, String> headers;

  /// Parsed response body (decoded JSON envelope or raw text).
  final Object? body;

  @override
  String get kind => 'CloudMediaApiException';
}

/// 400 / 422: the request was rejected by validation.
class ValidationException extends CloudMediaApiException {
  ValidationException(
    super.message, {
    super.statusCode = 400,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'ValidationException';
}

/// 401: missing or invalid credentials / upload token.
class AuthenticationException extends CloudMediaApiException {
  AuthenticationException(
    super.message, {
    super.statusCode = 401,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'AuthenticationException';
}

/// 403: the credentials lack the required scope or role.
class PermissionDeniedException extends CloudMediaApiException {
  PermissionDeniedException(
    super.message, {
    super.statusCode = 403,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'PermissionDeniedException';
}

/// 404: the resource does not exist (or is not visible to these credentials).
class NotFoundException extends CloudMediaApiException {
  NotFoundException(
    super.message, {
    super.statusCode = 404,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'NotFoundException';
}

/// 409: conflict (duplicate public id, folder not empty, …).
class ConflictException extends CloudMediaApiException {
  ConflictException(
    super.message, {
    super.statusCode = 409,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'ConflictException';
}

/// 413: the file or body is larger than allowed.
class PayloadTooLargeException extends CloudMediaApiException {
  PayloadTooLargeException(
    super.message, {
    super.statusCode = 413,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'PayloadTooLargeException';
}

/// 429: rate limited. [retryAfter] says how long the server asked to wait.
class RateLimitException extends CloudMediaApiException {
  RateLimitException(
    super.message, {
    super.statusCode = 429,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });

  /// Seconds the server asked us to wait (`Retry-After` header or `details.retryAfterSeconds`),
  /// when known.
  num? get retryAfter => retryAfterSeconds(headers, details);

  @override
  String get kind => 'RateLimitException';
}

/// 5xx: server-side failure.
class ServerException extends CloudMediaApiException {
  ServerException(
    super.message, {
    super.statusCode = 500,
    super.error,
    super.requestId,
    super.details,
    super.headers,
    super.body,
  });
  @override
  String get kind => 'ServerException';
}

/// No response: DNS / TCP / TLS failure or a closed client.
class ConnectionException extends CloudMediaException {
  ConnectionException(super.message, {super.cause, super.details});
  @override
  String get kind => 'ConnectionException';
}

/// A request (or `waitForJob`) did not finish in time.
class TimeoutException extends ConnectionException {
  TimeoutException(super.message, {super.cause, super.details});
  @override
  String get kind => 'TimeoutException';
}

/// Alias of the SDK's [TimeoutException] for code that also imports `dart:async`.
typedef CloudMediaTimeoutException = TimeoutException;

/// Invalid transformation or URL options (raised locally, before any request).
class TransformationException extends CloudMediaException {
  TransformationException(super.message);
  @override
  String get kind => 'TransformationException';
}

/// Webhook signature missing, malformed, expired or not matching.
class WebhookSignatureException extends CloudMediaException {
  WebhookSignatureException(super.message, {super.cause});
  @override
  String get kind => 'WebhookSignatureException';
}

/// Misconfiguration (missing credentials, missing mediaUrl, secret in a browser, …).
class ConfigurationException extends CloudMediaException {
  ConfigurationException(super.message);
  @override
  String get kind => 'ConfigurationException';
}

/// Builds the typed exception for an HTTP status.
CloudMediaApiException apiExceptionFor(
  int statusCode,
  String message, {
  String? error,
  String? requestId,
  Object? details,
  Map<String, String>? headers,
  Object? body,
}) {
  if (statusCode == 400 || statusCode == 422) {
    return ValidationException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 401) {
    return AuthenticationException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 403) {
    return PermissionDeniedException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 404) {
    return NotFoundException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 409) {
    return ConflictException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 413) {
    return PayloadTooLargeException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode == 429) {
    return RateLimitException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  if (statusCode >= 500) {
    return ServerException(
      message,
      statusCode: statusCode,
      error: error,
      requestId: requestId,
      details: details,
      headers: headers,
      body: body,
    );
  }
  return CloudMediaApiException(
    message,
    statusCode: statusCode,
    error: error,
    requestId: requestId,
    details: details,
    headers: headers,
    body: body,
  );
}

final RegExp _deltaSeconds = RegExp(r'^\d+(\.\d+)?$');

/// Seconds to wait from `Retry-After` (delta-seconds or HTTP date) or
/// `details.retryAfterSeconds`. [headers] must use lower-case names.
num? retryAfterSeconds(
  Map<String, String> headers,
  Object? details, {
  DateTime? now,
}) {
  final raw = headers['retry-after'];
  if (raw != null && raw.trim().isNotEmpty) {
    final value = raw.trim();
    if (_deltaSeconds.hasMatch(value)) return num.parse(value);
    final date = parseHttpDate(value);
    if (date != null) {
      final ms = date.millisecondsSinceEpoch -
          (now ?? DateTime.now()).millisecondsSinceEpoch;
      return ms <= 0 ? 0 : ms / 1000;
    }
  }
  if (details is Map && details.containsKey('retryAfterSeconds')) {
    final v = details['retryAfterSeconds'];
    final n = v is num ? v : (v is String ? parseNumericString(v) : null);
    if (n != null && n.isFinite && n >= 0) return n;
  }
  return null;
}

const List<String> _months = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

final RegExp _imfFixdate = RegExp(
  r'^[A-Za-z]{3},\s*(\d{1,2})[ -]([A-Za-z]{3})[ -](\d{2,4})\s+(\d{2}):(\d{2}):(\d{2})\s*GMT$',
);

/// Parses an HTTP date (`Wed, 21 Oct 2015 07:28:00 GMT`, RFC 850 style, or ISO-8601).
/// Works on every platform (no `dart:io`).
DateTime? parseHttpDate(String value) {
  final m = _imfFixdate.firstMatch(value.trim());
  if (m != null) {
    final month = _months.indexOf(m.group(2)!.toLowerCase());
    if (month < 0) return null;
    var year = int.parse(m.group(3)!);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    return DateTime.utc(
      year,
      month + 1,
      int.parse(m.group(1)!),
      int.parse(m.group(4)!),
      int.parse(m.group(5)!),
      int.parse(m.group(6)!),
    );
  }
  return DateTime.tryParse(value.trim());
}
