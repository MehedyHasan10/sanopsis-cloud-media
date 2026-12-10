import 'dart:convert';

import 'package:cloudmedia/cloudmedia.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// Returns an upload token for [file], usually by calling your backend.
typedef UploadTokenFetcher = Future<UploadTokenResponse> Function(UploadSource file);

/// Uploads from an app without the API secret.
///
/// 1. It asks YOUR backend for a short-lived upload token: `POST tokenEndpoint` with the JSON body
///    `{filename, size, type}`. The backend replies `{token, expiresAt, uploadUrl?, header?}`. The
///    backend creates the token with the server SDKs (`createUploadToken`), for example the Next.js
///    `createUploadTokenHandler` or a PHP / Dart endpoint.
/// 2. It uploads to CloudMedia with the `X-Upload-Token` header and no Authorization header,
///    reporting progress. Large files use resumable sessions automatically.
///
/// CLOUDMEDIA_API_KEY / CLOUDMEDIA_API_SECRET exist only on that backend.
class CloudMediaUploader {
  CloudMediaUploader({
    this.tokenEndpoint,
    this.getToken,
    this.apiUrl,
    this.tokenHeaders = const {},
    this.defaultOptions = const UploadOptions(),
    http.Client? httpClient,
  })  : assert(tokenEndpoint != null || getToken != null, 'CloudMediaUploader needs tokenEndpoint or getToken'),
        _http = httpClient ?? http.Client(),
        _ownsClient = httpClient == null;

  /// Endpoint on your backend that returns an upload token.
  final Uri? tokenEndpoint;

  /// Custom token fetcher. It overrides [tokenEndpoint], for example to add app-specific
  /// authentication.
  final UploadTokenFetcher? getToken;

  /// Public API origin. It is only used when a token response has no `uploadUrl`.
  final String? apiUrl;

  /// Headers sent to [tokenEndpoint], for example your app's session token. They are never sent
  /// to CloudMedia.
  final Map<String, String> tokenHeaders;

  /// Upload options applied to every upload. Per-call options win.
  final UploadOptions defaultOptions;

  final http.Client _http;
  final bool _ownsClient;

  /// Gets an upload token for [file] from [getToken] or [tokenEndpoint].
  Future<UploadTokenResponse> fetchToken(UploadSource file) async {
    final custom = getToken;
    if (custom != null) return custom(file);
    final endpoint = tokenEndpoint;
    if (endpoint == null) throw ConfigurationException('CloudMediaUploader needs tokenEndpoint or getToken');
    final http.Response response;
    try {
      response = await _http.post(
        endpoint,
        headers: {'Content-Type': 'application/json', 'Accept': 'application/json', ...tokenHeaders},
        body: jsonEncode({'filename': file.filename, 'size': file.size, 'type': file.contentType}),
      );
    } on http.ClientException catch (e) {
      throw ConnectionException('Upload token request failed: ${e.message}', cause: e);
    }
    final text = utf8.decode(response.bodyBytes, allowMalformed: true);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final snippet = text.length > 200 ? text.substring(0, 200) : text;
      throw CloudMediaException('Upload token request failed (${response.statusCode}): $snippet',
          statusCode: response.statusCode);
    }
    final Object? json;
    try {
      json = jsonDecode(text);
    } on FormatException catch (e) {
      throw CloudMediaException('Upload token endpoint returned invalid JSON', cause: e);
    }
    final token = UploadTokenResponse.fromJson(json);
    if (token.token.isEmpty) throw CloudMediaException('Upload token endpoint returned no token');
    return token;
  }

  /// Fetches a token, then uploads [file] with it. [onProgress] receives byte progress.
  Future<AssetDto> upload(
    UploadSource file, {
    UploadOptions? options,
    void Function(UploadProgress progress)? onProgress,
  }) async {
    final token = await fetchToken(file);
    var merged = defaultOptions.merge(options);
    if (onProgress != null) merged = merged.merge(UploadOptions(onProgress: onProgress));
    // No credentials: this client can only use the token.
    final client = CloudMedia(apiUrl: apiUrl, httpClient: _http);
    return client.uploadWithToken(file, token, merged);
  }

  /// Closes the HTTP client if this uploader created it.
  void close() {
    if (_ownsClient) _http.close();
  }
}

/// State of a [CloudMediaUploadController].
enum CloudMediaUploadStatus { idle, uploading, success, failure }

/// A [ChangeNotifier] around [CloudMediaUploader] for building upload UIs.
///
/// ```dart
/// AnimatedBuilder(
///   animation: controller,
///   builder: (context, _) => controller.isUploading
///       ? LinearProgressIndicator(value: controller.progress)
///       : const SizedBox.shrink(),
/// );
/// ```
class CloudMediaUploadController extends ChangeNotifier {
  CloudMediaUploadController(this.uploader);

  final CloudMediaUploader uploader;

  CloudMediaUploadStatus _status = CloudMediaUploadStatus.idle;
  double _progress = 0;
  AssetDto? _asset;
  CloudMediaException? _error;
  bool _disposed = false;

  CloudMediaUploadStatus get status => _status;

  /// Upload progress from 0 to 1.
  double get progress => _progress;

  /// The asset that was uploaded last.
  AssetDto? get asset => _asset;

  /// The error from the last failed upload.
  CloudMediaException? get error => _error;

  bool get isUploading => _status == CloudMediaUploadStatus.uploading;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  /// Uploads [file]. Returns the asset, or null on failure (the error is in [error]). It never
  /// throws for upload errors.
  Future<AssetDto?> upload(UploadSource file, {UploadOptions? options}) async {
    if (isUploading) throw StateError('An upload is already in progress');
    _status = CloudMediaUploadStatus.uploading;
    _progress = 0;
    _asset = null;
    _error = null;
    _notify();
    try {
      final result = await uploader.upload(file, options: options, onProgress: (p) {
        _progress = p.ratio;
        _notify();
      });
      _asset = result;
      _progress = 1;
      _status = CloudMediaUploadStatus.success;
      return result;
    } catch (e) {
      _error = e is CloudMediaException ? e : CloudMediaException('$e', cause: e);
      _status = CloudMediaUploadStatus.failure;
      return null;
    } finally {
      _notify();
    }
  }

  /// Back to idle.
  void reset() {
    if (isUploading) return;
    _status = CloudMediaUploadStatus.idle;
    _progress = 0;
    _asset = null;
    _error = null;
    _notify();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
