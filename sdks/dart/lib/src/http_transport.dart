/// HTTP transport: auth headers, timeouts and retries (429 / 5xx / network) honouring
/// `Retry-After`. Built on an injectable `package:http` [http.Client].
library;

import 'dart:async' as async;
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'crypto_utils.dart';
import 'errors.dart';
import 'numbers.dart';
import 'platform/platform.dart' as platform;
import 'version.dart';

/// Waits for [delay] (injectable so tests do not sleep).
typedef Sleeper = Future<void> Function(Duration delay);

/// Current time (injectable for tests).
typedef Clock = DateTime Function();

/// How a request authenticates.
enum AuthMode {
  /// `Authorization: Basic base64(apiKey:apiSecret)` (or Bearer access token).
  credentials,

  /// No Authorization header (upload tokens, signed upload fields).
  none,
}

/// A request body that can be re-opened for every attempt.
class RequestBody {
  RequestBody._(this.open, this.length, this.contentType);

  /// `application/json` body.
  factory RequestBody.json(Object? value) {
    final bytes = utf8.encode(jsonEncode(value));
    return RequestBody._(
      () => Stream<List<int>>.value(bytes),
      bytes.length,
      'application/json',
    );
  }

  /// Raw bytes.
  factory RequestBody.bytes(List<int> bytes, String contentType) =>
      RequestBody._(
        () => Stream<List<int>>.value(bytes),
        bytes.length,
        contentType,
      );

  /// A stream of exactly [length] bytes, re-created by [open] for each attempt.
  factory RequestBody.stream(
    Stream<List<int>> Function() open,
    int length,
    String contentType,
  ) =>
      RequestBody._(open, length, contentType);

  final Stream<List<int>> Function() open;
  final int length;
  final String contentType;
}

/// `<apiUrl>/api/v1` (the suffix is added once).
String apiBaseFor(String apiUrl) {
  final trimmed = apiUrl.replaceAll(RegExp(r'/+$'), '');
  return trimmed.endsWith('/api/v1') ? trimmed : '$trimmed/api/v1';
}

String _queryValue(Object? v) => v is num ? jsNumberToString(v) : '$v';

/// Encodes query parameters: null / empty values are skipped, lists are comma-joined, booleans
/// are `true` / `false`, dates are ISO-8601 UTC. Returns `''` or `?a=b&…`.
String encodeQuery(Map<String, Object?>? query) {
  if (query == null) return '';
  final parts = <String>[];
  query.forEach((key, value) {
    if (value == null || value == '') return;
    final String str;
    if (value is DateTime) {
      str = value.toUtc().toIso8601String();
    } else if (value is Iterable) {
      str = value.map(_queryValue).join(',');
    } else {
      str = _queryValue(value);
    }
    if (str.isEmpty) return;
    parts.add('${Uri.encodeComponent(key)}=${Uri.encodeComponent(str)}');
  });
  return parts.isEmpty ? '' : '?${parts.join('&')}';
}

Map<String, String> _lowerCaseHeaders(Map<String, String> headers) => {
      for (final e in headers.entries) e.key.toLowerCase(): e.value,
    };

class _BodyRequest extends http.BaseRequest {
  _BodyRequest(super.method, super.url, this._body) {
    contentLength = _body?.length ?? 0;
  }

  final RequestBody? _body;

  @override
  http.ByteStream finalize() {
    super.finalize();
    final body = _body;
    return http.ByteStream(
      body == null ? const Stream<List<int>>.empty() : body.open(),
    );
  }
}

/// The transport used by `CloudMedia`. Not part of the public API.
class HttpTransport {
  HttpTransport({
    required this.apiUrl,
    this.apiKey,
    this.apiSecret,
    this.accessToken,
    required this.timeout,
    required this.maxRetries,
    required this.maxRetryDelay,
    required this.client,
    required this.sleep,
    required this.clock,
    Map<String, String>? headers,
    Random? random,
  })  : defaultHeaders = headers ?? const {},
        _random = random ?? Random();

  final String apiUrl;
  final String? apiKey;
  final String? apiSecret;
  final String? accessToken;
  final Duration timeout;
  final int maxRetries;
  final Duration maxRetryDelay;
  final http.Client client;
  final Sleeper sleep;
  final Clock clock;
  final Map<String, String> defaultHeaders;
  final Random _random;

  /// `<apiUrl>/api/v1`.
  String get apiBase => apiBaseFor(apiUrl);

  /// Absolute URL for [path] (relative to [apiBase]) or an absolute `http(s)://` URL.
  Uri resolve(String path, [Map<String, Object?>? query]) {
    final String url;
    if (path.startsWith('http://') || path.startsWith('https://')) {
      url = path;
    } else {
      if (apiUrl.isEmpty) {
        throw ConfigurationException('apiUrl is required for API calls');
      }
      url = apiBase + (path.startsWith('/') ? path : '/$path');
    }
    final qs = encodeQuery(query);
    return Uri.parse(
      qs.isEmpty
          ? url
          : (url.contains('?') ? '$url&${qs.substring(1)}' : '$url$qs'),
    );
  }

  /// Authorization header for API credentials (Basic) or an access token (Bearer).
  Map<String, String> authHeaders() {
    final key = apiKey;
    final secret = apiSecret;
    if (key != null && key.isNotEmpty && secret != null && secret.isNotEmpty) {
      return {'Authorization': basicAuth(key, secret)};
    }
    final token = accessToken;
    if (token != null && token.isNotEmpty) {
      return {'Authorization': 'Bearer $token'};
    }
    return const {};
  }

  /// Exponential back-off with jitter: 0.5 s, 1 s, 2 s, … × 0.75–1.25, capped by maxRetryDelay.
  Duration backoffDelay(int attempt) {
    final baseMs = min(
      maxRetryDelay.inMilliseconds.toDouble(),
      500.0 * pow(2, attempt),
    );
    return Duration(
      milliseconds: (baseMs * (0.75 + _random.nextDouble() * 0.5)).round(),
    );
  }

  bool _isNetworkError(Object error) =>
      error is http.ClientException || platform.isPlatformNetworkError(error);

  /// Sends with retries and returns a successful (2xx) response whose body is unread.
  /// Throws typed [CloudMediaException]s otherwise.
  Future<http.StreamedResponse> send(
    String method,
    String path, {
    Map<String, Object?>? query,
    RequestBody? body,
    Map<String, String>? headers,
    AuthMode auth = AuthMode.credentials,
    int? maxRetries,
  }) async {
    final retries = maxRetries ?? this.maxRetries;
    final uri = resolve(path, query);
    final requestHeaders = <String, String>{
      'Accept': 'application/json',
      ...defaultHeaders,
    };
    if (!platform.isBrowser) requestHeaders['User-Agent'] = sdkUserAgent;
    if (auth == AuthMode.credentials) requestHeaders.addAll(authHeaders());
    if (body != null) requestHeaders['Content-Type'] = body.contentType;
    if (headers != null) requestHeaders.addAll(headers);

    for (var attempt = 0;; attempt++) {
      final request = _BodyRequest(method, uri, body);
      request.headers.addAll(requestHeaders);
      http.StreamedResponse? response;
      CloudMediaException? failure;
      StackTrace? failureStack;
      try {
        response = await client.send(request).timeout(timeout);
      } on async.TimeoutException catch (e, st) {
        failure = TimeoutException(
          'Request timed out after ${timeout.inMilliseconds} ms: $method $path',
          cause: e,
        );
        failureStack = st;
      } on CloudMediaException {
        rethrow;
      } catch (e, st) {
        if (!_isNetworkError(e)) rethrow;
        failure = ConnectionException(
          'Network error: $method $path: $e',
          cause: e,
        );
        failureStack = st;
      }
      if (response == null) {
        if (attempt < retries) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        Error.throwWithStackTrace(failure!, failureStack ?? StackTrace.current);
      }
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return response;
      }

      final error = await _errorFromResponse(response);
      final retryable =
          response.statusCode == 429 || response.statusCode >= 500;
      if (retryable && attempt < retries) {
        final after = retryAfterSeconds(
          error.headers,
          error.details,
          now: clock(),
        );
        final delay = after != null
            ? Duration(microseconds: (after * 1000000).round())
            : backoffDelay(attempt);
        if (delay <= maxRetryDelay) {
          await sleep(delay);
          continue;
        }
      }
      throw error;
    }
  }

  Future<CloudMediaApiException> _errorFromResponse(
    http.StreamedResponse response,
  ) async {
    final headers = _lowerCaseHeaders(response.headers);
    var text = '';
    try {
      text = utf8.decode(
        await response.stream.toBytes().timeout(timeout),
        allowMalformed: true,
      );
    } catch (_) {
      // Body unreadable: keep the status line.
    }
    Object? body;
    if (text.isNotEmpty) {
      try {
        body = jsonDecode(text);
      } on FormatException {
        body = text;
      }
    }
    final envelope = body is Map ? body : const <String, Object?>{};
    final envelopeMessage = envelope['message'];
    final String message;
    if (envelopeMessage is String && envelopeMessage.isNotEmpty) {
      message = envelopeMessage;
    } else if (body is String && body.isNotEmpty) {
      message = body.length > 500 ? body.substring(0, 500) : body;
    } else {
      message = 'HTTP ${response.statusCode}';
    }
    final envelopeError = envelope['error'];
    final envelopeRequestId = envelope['requestId'];
    return apiExceptionFor(
      response.statusCode,
      message,
      error: envelopeError is String
          ? envelopeError
          : (response.reasonPhrase ?? ''),
      requestId: envelopeRequestId is String
          ? envelopeRequestId
          : headers['x-request-id'],
      details: envelope['details'],
      headers: headers,
      body: body,
    );
  }

  /// Reads the whole body of a successful response.
  Future<Uint8List> readBody(
    http.StreamedResponse response,
    String method,
    String path,
  ) async {
    try {
      return await response.stream.toBytes().timeout(timeout);
    } on async.TimeoutException catch (e) {
      throw TimeoutException(
        'Timed out reading the response of $method $path',
        cause: e,
      );
    } catch (e) {
      if (e is CloudMediaException || !_isNetworkError(e)) rethrow;
      throw ConnectionException(
        'Network error while reading $method $path: $e',
        cause: e,
      );
    }
  }

  /// Sends and decodes the response: JSON when possible, else text; null for 204 / empty.
  Future<dynamic> request(
    String method,
    String path, {
    Map<String, Object?>? query,
    RequestBody? body,
    Map<String, String>? headers,
    AuthMode auth = AuthMode.credentials,
    int? maxRetries,
  }) async {
    final response = await send(
      method,
      path,
      query: query,
      body: body,
      headers: headers,
      auth: auth,
      maxRetries: maxRetries,
    );
    final bytes = await readBody(response, method, path);
    if (response.statusCode == 204 || bytes.isEmpty) return null;
    final text = utf8.decode(bytes, allowMalformed: true);
    final contentType =
        _lowerCaseHeaders(response.headers)['content-type'] ?? '';
    if (contentType.contains('json') ||
        RegExp(r'^[\[{"]').hasMatch(text.trimLeft())) {
      try {
        return jsonDecode(text);
      } on FormatException {
        // Fall through to text.
      }
    }
    return text;
  }

  /// Sends and returns the raw response bytes.
  Future<Uint8List> requestBytes(
    String method,
    String path, {
    Map<String, Object?>? query,
    RequestBody? body,
    Map<String, String>? headers,
  }) async {
    final response = await send(
      method,
      path,
      query: query,
      body: body,
      headers: headers,
    );
    return readBody(response, method, path);
  }
}
