/// The CloudMedia API client.
library;

import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'crypto_utils.dart';
import 'delivery.dart';
import 'errors.dart';
import 'http_transport.dart';
import 'models.dart';
import 'multipart.dart';
import 'platform/platform.dart' as platform;
import 'signing.dart' as signing;
import 'transformation.dart';
import 'upload_options.dart';
import 'upload_source.dart';

part 'resources.dart';

/// Client configuration.
///
/// SECURITY: [apiSecret] is for servers only. Never ship it in a browser, mobile or Flutter
/// app: apps get short-lived upload tokens from your backend (`createUploadToken`) and use
/// unsigned delivery URLs (or signed URLs minted by your backend).
class CloudMediaConfig {
  const CloudMediaConfig({
    this.apiUrl,
    this.mediaUrl,
    this.cloudName,
    this.apiKey,
    this.apiSecret,
    this.accessToken,
    this.uploadToken,
    this.timeout = const Duration(seconds: 60),
    this.maxRetries = 2,
    this.maxRetryDelay = const Duration(seconds: 60),
    this.chunkThreshold = defaultChunkThreshold,
    this.partSize,
    this.partConcurrency = 3,
    this.headers = const {},
    this.dangerouslyAllowBrowser = false,
  });

  /// Reads CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY and
  /// CLOUDMEDIA_API_SECRET from [environment] (default: the process environment on dart:io,
  /// empty elsewhere). Empty values count as unset.
  factory CloudMediaConfig.fromEnv([Map<String, String>? environment]) {
    final env = environment ?? platform.platformEnvironment();
    String? read(String name) {
      final value = env[name];
      return value == null || value.isEmpty ? null : value;
    }

    return CloudMediaConfig(
      apiUrl: read('CLOUDMEDIA_API_URL'),
      mediaUrl: read('CLOUDMEDIA_MEDIA_URL'),
      cloudName: read('CLOUDMEDIA_CLOUD_NAME'),
      apiKey: read('CLOUDMEDIA_API_KEY'),
      apiSecret: read('CLOUDMEDIA_API_SECRET'),
    );
  }

  /// API origin, e.g. `https://api.cloud.example.com` (`/api/v1` is appended when missing).
  final String? apiUrl;

  /// Media delivery origin, e.g. `https://media.example.com`.
  final String? mediaUrl;

  /// Project cloud name (first delivery URL segment). Null for a verified custom domain.
  final String? cloudName;

  final String? apiKey;

  /// API secret: SERVER-SIDE ONLY.
  final String? apiSecret;

  /// Dashboard access token (Bearer): alternative to API credentials.
  final String? accessToken;

  /// Upload token (`X-Upload-Token`) used for uploads when there are no API credentials.
  final String? uploadToken;

  /// Per-attempt request timeout (default 60 s).
  final Duration timeout;

  /// Retries for 429 / 5xx / network errors (default 2).
  final int maxRetries;

  /// Longest single retry wait; a longer `Retry-After` fails fast (default 60 s).
  final Duration maxRetryDelay;

  /// Files larger than this use resumable sessions (default 32 MiB).
  final int chunkThreshold;

  /// Preferred part size for resumable uploads (default: the server decides).
  final int? partSize;

  /// Parallel part uploads (default 3).
  final int partConcurrency;

  /// Extra headers on every API request.
  final Map<String, String> headers;

  /// Allow [apiSecret] in a browser build (trusted internal tools only: the secret becomes public).
  final bool dangerouslyAllowBrowser;

  /// The subset needed to build delivery URLs.
  UrlConfig get urlConfig => UrlConfig(
        mediaUrl: mediaUrl,
        cloudName: cloudName,
        apiKey: apiKey,
        apiSecret: apiSecret,
      );

  CloudMediaConfig copyWith({
    String? apiUrl,
    String? mediaUrl,
    String? cloudName,
    String? apiKey,
    String? apiSecret,
    String? accessToken,
    String? uploadToken,
    Duration? timeout,
    int? maxRetries,
    Duration? maxRetryDelay,
    int? chunkThreshold,
    int? partSize,
    int? partConcurrency,
    Map<String, String>? headers,
    bool? dangerouslyAllowBrowser,
  }) =>
      CloudMediaConfig(
        apiUrl: apiUrl ?? this.apiUrl,
        mediaUrl: mediaUrl ?? this.mediaUrl,
        cloudName: cloudName ?? this.cloudName,
        apiKey: apiKey ?? this.apiKey,
        apiSecret: apiSecret ?? this.apiSecret,
        accessToken: accessToken ?? this.accessToken,
        uploadToken: uploadToken ?? this.uploadToken,
        timeout: timeout ?? this.timeout,
        maxRetries: maxRetries ?? this.maxRetries,
        maxRetryDelay: maxRetryDelay ?? this.maxRetryDelay,
        chunkThreshold: chunkThreshold ?? this.chunkThreshold,
        partSize: partSize ?? this.partSize,
        partConcurrency: partConcurrency ?? this.partConcurrency,
        headers: headers ?? this.headers,
        dangerouslyAllowBrowser:
            dangerouslyAllowBrowser ?? this.dangerouslyAllowBrowser,
      );

  @override
  String toString() =>
      'CloudMediaConfig(apiUrl: $apiUrl, mediaUrl: $mediaUrl, cloudName: $cloudName, '
      'apiKey: $apiKey, apiSecret: ${apiSecret == null ? null : '***'})';
}

/// Where upload requests go and how they authenticate.
class _UploadTarget {
  const _UploadTarget({
    this.prefix = '',
    this.uploadUrl,
    this.auth = AuthMode.credentials,
    this.headers = const {},
  });

  /// `''` (relative to the client's API base) or an absolute API base.
  final String prefix;

  /// Absolute upload URL from an upload token response.
  final String? uploadUrl;
  final AuthMode auth;
  final Map<String, String> headers;

  String get uploadPath => uploadUrl ?? '$prefix/upload';
  String get bulkPath => '$prefix/upload/bulk';
  String get sessionsPath => '$prefix/upload/sessions';
  String sessionPath(String id) => '$sessionsPath/${Uri.encodeComponent(id)}';
}

/// Runs [worker] over [items] with at most [concurrency] in flight. Stops scheduling after the
/// first failure and rethrows it once running workers finished.
Future<void> _runPool<T>(
  List<T> items,
  int concurrency,
  Future<void> Function(T item) worker,
) async {
  var next = 0;
  Object? failure;
  StackTrace? failureStack;
  Future<void> lane() async {
    while (failure == null && next < items.length) {
      final item = items[next++];
      try {
        await worker(item);
      } catch (e, st) {
        failure ??= e;
        failureStack ??= st;
      }
    }
  }

  final lanes = max(1, min(concurrency, items.length));
  await Future.wait([for (var i = 0; i < lanes; i++) lane()]);
  final error = failure;
  if (error != null) {
    Error.throwWithStackTrace(error, failureStack ?? StackTrace.current);
  }
}

/// The CloudMedia client.
///
/// ```dart
/// final cm = CloudMedia.fromEnv(); // server-side: CLOUDMEDIA_* env vars
/// final asset = await cm.upload(UploadSource.path('photo.jpg'),
///     const UploadOptions(folder: 'products', tags: ['shoes']));
/// cm.url(asset.publicId, {'width': 600, 'crop': 'fill', 'format': 'webp'});
/// ```
class CloudMedia {
  /// Creates a client. [httpClient], [sleep] and [clock] are injectable for tests.
  factory CloudMedia({
    String? apiUrl,
    String? mediaUrl,
    String? cloudName,
    String? apiKey,
    String? apiSecret,
    String? accessToken,
    String? uploadToken,
    Duration timeout = const Duration(seconds: 60),
    int maxRetries = 2,
    Duration maxRetryDelay = const Duration(seconds: 60),
    int chunkThreshold = defaultChunkThreshold,
    int? partSize,
    int partConcurrency = 3,
    Map<String, String> headers = const {},
    bool dangerouslyAllowBrowser = false,
    http.Client? httpClient,
    Sleeper? sleep,
    Clock? clock,
  }) =>
      CloudMedia.withConfig(
        CloudMediaConfig(
          apiUrl: apiUrl,
          mediaUrl: mediaUrl,
          cloudName: cloudName,
          apiKey: apiKey,
          apiSecret: apiSecret,
          accessToken: accessToken,
          uploadToken: uploadToken,
          timeout: timeout,
          maxRetries: maxRetries,
          maxRetryDelay: maxRetryDelay,
          chunkThreshold: chunkThreshold,
          partSize: partSize,
          partConcurrency: partConcurrency,
          headers: headers,
          dangerouslyAllowBrowser: dangerouslyAllowBrowser,
        ),
        httpClient: httpClient,
        sleep: sleep,
        clock: clock,
      );

  /// Creates a client from a [CloudMediaConfig].
  factory CloudMedia.withConfig(
    CloudMediaConfig config, {
    http.Client? httpClient,
    Sleeper? sleep,
    Clock? clock,
  }) {
    final secret = config.apiSecret;
    if (platform.isBrowser &&
        secret != null &&
        secret.isNotEmpty &&
        !config.dangerouslyAllowBrowser) {
      throw ConfigurationException(
        'apiSecret must never be used in a browser. Create upload tokens / signatures on your server, '
        'or pass dangerouslyAllowBrowser: true for trusted internal tools.',
      );
    }
    final client = httpClient ?? http.Client();
    final sleeper = sleep ?? _defaultSleep;
    final now = clock ?? DateTime.now;
    final transport = HttpTransport(
      apiUrl: config.apiUrl ?? '',
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      accessToken: config.accessToken,
      timeout: config.timeout,
      maxRetries: config.maxRetries,
      maxRetryDelay: config.maxRetryDelay,
      client: client,
      sleep: sleeper,
      clock: now,
      headers: config.headers,
    );
    return CloudMedia._(
      config,
      client,
      httpClient == null,
      sleeper,
      now,
      transport,
    );
  }

  /// Creates a client from CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME,
  /// CLOUDMEDIA_API_KEY and CLOUDMEDIA_API_SECRET ([environment] defaults to the process
  /// environment on dart:io). Use `CloudMedia.withConfig(CloudMediaConfig.fromEnv().copyWith(…))`
  /// to override values.
  factory CloudMedia.fromEnv({
    Map<String, String>? environment,
    http.Client? httpClient,
    Sleeper? sleep,
    Clock? clock,
  }) =>
      CloudMedia.withConfig(
        CloudMediaConfig.fromEnv(environment),
        httpClient: httpClient,
        sleep: sleep,
        clock: clock,
      );

  CloudMedia._(
    this.config,
    this._httpClient,
    this._ownsHttpClient,
    this._sleep,
    this._clock,
    this._transport,
  );

  static Future<void> _defaultSleep(Duration delay) =>
      Future<void>.delayed(delay);

  /// The configuration this client was created with.
  final CloudMediaConfig config;
  final http.Client _httpClient;
  final bool _ownsHttpClient;
  final Sleeper _sleep;
  final Clock _clock;
  final HttpTransport _transport;

  /// `/assets` endpoints.
  late final AssetsResource assets = AssetsResource._(this);

  /// `/folders` endpoints.
  late final FoldersResource folders = FoldersResource._(this);

  /// `/jobs` endpoints.
  late final JobsResource jobs = JobsResource._(this);

  /// `/usage` endpoint.
  late final UsageResource usage = UsageResource._(this);

  /// API base URL (`<apiUrl>/api/v1`).
  String get apiBase => _transport.apiBase;

  /// Closes the underlying HTTP client if this instance created it.
  void close() {
    if (_ownsHttpClient) _httpClient.close();
  }

  /// Low-level escape hatch for endpoints without a dedicated method. [path] is relative to
  /// `/api/v1`; [body] is sent as JSON. Returns decoded JSON (or text / null).
  Future<dynamic> request(
    String method,
    String path, {
    Map<String, Object?>? query,
    Object? body,
  }) =>
      _transport.request(
        method.toUpperCase(),
        path.startsWith('/') ? path : '/$path',
        query: query,
        body: body == null ? null : RequestBody.json(body),
      );

  // -------------------------------------------------------------------------------------------
  // URL helpers (no network)
  // -------------------------------------------------------------------------------------------

  /// Delivery URL. [options]: `transformation`, `format` (extension), `version`, `category`,
  /// `download`, `signed` (+ `expiresIn` / `expiresAt`, server-side only) and any inline
  /// transformation option (`width`, `crop`, …), appended as the last step.
  String url(String publicId, [Map<String, Object?> options = const {}]) =>
      buildUrl(config.urlConfig, publicId, options, now: _clock());

  /// Signed delivery URL (`?exp=&sig=&key=`). Server-side only: needs the API secret.
  String signedUrl(
    String publicId, [
    Map<String, Object?> options = const {},
  ]) =>
      buildSignedUrl(config.urlConfig, publicId, options, now: _clock());

  /// Responsive `srcset` value; [options] are URL options plus `widths`.
  String srcset(String publicId, [Map<String, Object?> options = const {}]) =>
      buildSrcset(config.urlConfig, publicId, options, now: _clock());

  /// Builds a transformation string (canonical order). See [Transformation.build].
  String transformation(Object? input) => buildTransformation(input);

  // -------------------------------------------------------------------------------------------
  // Uploads
  // -------------------------------------------------------------------------------------------

  _UploadTarget _targetFor(UploadOptions options) {
    if (options.signedParams != null) {
      return const _UploadTarget(auth: AuthMode.none);
    }
    final token = options.uploadToken;
    if (token != null && token.isNotEmpty) {
      return _UploadTarget(
        auth: AuthMode.none,
        headers: {UploadTokenResponse.defaultHeader: token},
      );
    }
    final hasCredentials = ((config.apiKey ?? '').isNotEmpty &&
            (config.apiSecret ?? '').isNotEmpty) ||
        (config.accessToken ?? '').isNotEmpty;
    final configToken = config.uploadToken;
    if (configToken != null && configToken.isNotEmpty && !hasCredentials) {
      return _UploadTarget(
        auth: AuthMode.none,
        headers: {UploadTokenResponse.defaultHeader: configToken},
      );
    }
    return const _UploadTarget();
  }

  /// Uploads a file (`POST /upload`, multipart: fields first, then the file). Files larger than
  /// `chunkThreshold` (32 MiB) automatically use a resumable session.
  Future<AssetDto> upload(
    UploadSource file, [
    UploadOptions options = const UploadOptions(),
  ]) =>
      _upload(file, options, _targetFor(options));

  /// Uploads with an upload token (from your backend's `createUploadToken`): `X-Upload-Token`
  /// header, no Authorization, posted to `token.uploadUrl` (sessions go to the same API base).
  /// This is the path for Flutter / mobile apps: no API secret needed.
  Future<AssetDto> uploadWithToken(
    UploadSource file,
    UploadTokenResponse token, [
    UploadOptions options = const UploadOptions(),
  ]) {
    final url = token.uploadUrl?.replaceAll(RegExp(r'/+$'), '');
    var prefix = '';
    String? uploadUrl;
    if (url != null && url.isNotEmpty) {
      uploadUrl = url;
      if (url.endsWith('/upload')) {
        prefix = url.substring(0, url.length - '/upload'.length);
      }
    }
    return _upload(
      file,
      options,
      _UploadTarget(
        prefix: prefix,
        uploadUrl: uploadUrl,
        auth: AuthMode.none,
        headers: {token.header: token.token},
      ),
    );
  }

  Future<AssetDto> _upload(
    UploadSource input,
    UploadOptions options,
    _UploadTarget target,
  ) async {
    final file = input.withName(
      filename: options.filename,
      contentType: options.contentType,
    );
    final threshold = options.chunkThreshold ?? config.chunkThreshold;
    final resumable = options.sessionId != null ||
        (options.resumable ?? file.size > threshold);
    if (resumable) return _uploadResumable(file, options, target);

    final signed = options.signedParams;
    final fields =
        signed != null ? signed.entries.toList() : uploadFormFields(options);
    final multipart = MultipartBody(
      fields: fields,
      files: [MultipartFilePart('file', file)],
    );
    final onProgress = options.onProgress;
    onProgress?.call(UploadProgress(0, file.size));
    final body = RequestBody.stream(
      () => multipart.open(
        onFileBytes: onProgress == null
            ? null
            : (int sent) =>
                onProgress(UploadProgress(min(sent, file.size), file.size)),
      ),
      multipart.length,
      multipart.contentType,
    );
    final json = await _transport.request(
      'POST',
      target.uploadPath,
      body: body,
      auth: target.auth,
      headers: target.headers,
    );
    final asset = AssetDto.fromJson(asJsonMap(json));
    onProgress?.call(UploadProgress(file.size, file.size));
    return asset;
  }

  /// Uploads through a resumable session (`POST /upload/sessions` → `PUT …/parts/:n` →
  /// `POST …/complete`), whatever the size. Set `options.sessionId` to resume.
  Future<AssetDto> uploadResumable(
    UploadSource file, [
    UploadOptions options = const UploadOptions(),
  ]) =>
      _uploadResumable(
        file.withName(
            filename: options.filename, contentType: options.contentType),
        options,
        _targetFor(options),
      );

  /// Resumes an interrupted resumable upload: fetches the session, skips the parts the server
  /// already has and completes it. Fails when the session is not ACTIVE or the size differs.
  Future<AssetDto> resumeUpload(
    String sessionId,
    UploadSource file, [
    UploadOptions options = const UploadOptions(),
  ]) =>
      uploadResumable(file, options.merge(UploadOptions(sessionId: sessionId)));

  Future<AssetDto> _uploadResumable(
    UploadSource file,
    UploadOptions options,
    _UploadTarget target,
  ) async {
    UploadSessionDto session;
    final sessionId = options.sessionId;
    if (sessionId != null) {
      session = UploadSessionDto.fromJson(
        asJsonMap(
          await _transport.request(
            'GET',
            target.sessionPath(sessionId),
            auth: target.auth,
            headers: target.headers,
          ),
        ),
      );
      if (session.size != file.size) {
        throw CloudMediaException(
          'Upload session ${session.id} expects ${session.size} bytes but the file has ${file.size}',
        );
      }
      if (session.status != 'ACTIVE') {
        throw CloudMediaException(
          'Upload session ${session.id} is ${session.status}',
        );
      }
    } else {
      final body = uploadSessionBody(
        file.filename,
        file.size,
        options,
        partSize: options.partSize ?? config.partSize,
      );
      session = UploadSessionDto.fromJson(
        asJsonMap(
          await _transport.request(
            'POST',
            target.sessionsPath,
            body: RequestBody.json(body),
            auth: target.auth,
            headers: target.headers,
          ),
        ),
      );
    }
    options.onSession?.call(session);

    final partSize = session.partSize;
    final totalParts = session.totalParts;
    final expectedParts =
        partSize <= 0 ? -1 : (file.size + partSize - 1) ~/ partSize;
    if (partSize <= 0 ||
        (file.size > 0 && totalParts != expectedParts) ||
        (file.size == 0 && totalParts > 1)) {
      throw CloudMediaException(
        'Upload session ${session.id} has an invalid layout (partSize $partSize, totalParts $totalParts)',
      );
    }
    int sizeOf(int n) => min(file.size, n * partSize) - (n - 1) * partSize;
    final done =
        session.uploadedParts.where((n) => n >= 1 && n <= totalParts).toSet();
    var loaded = 0;
    for (final n in done) {
      loaded += sizeOf(n);
    }
    void report() =>
        options.onProgress?.call(UploadProgress(loaded, file.size));
    report();

    Future<void> put(int partNumber, Uint8List bytes) async {
      if (bytes.length != sizeOf(partNumber)) {
        throw CloudMediaException(
          'Part $partNumber of "${file.filename}" has ${bytes.length} bytes, expected ${sizeOf(partNumber)}',
        );
      }
      await _uploadPart(session.id, partNumber, bytes, target);
      loaded += bytes.length;
      report();
    }

    final pending = [
      for (var n = 1; n <= totalParts; n++)
        if (!done.contains(n)) n,
    ];
    if (pending.isNotEmpty) {
      if (file.supportsRangeReads) {
        await _runPool<int>(
          pending,
          options.partConcurrency ?? config.partConcurrency,
          (n) async {
            final start = (n - 1) * partSize;
            await put(
              n,
              await file.readRange(start, min(file.size, start + partSize)),
            );
          },
        );
      } else {
        await _streamParts(file, partSize, totalParts, done, put);
      }
    }
    final completed = await _transport.request(
      'POST',
      '${target.sessionPath(session.id)}/complete',
      auth: target.auth,
      headers: target.headers,
    );
    return AssetDto.fromJson(asJsonMap(completed));
  }

  /// Sequential part upload for sources without random access: reads the stream once and cuts
  /// it into exact parts, skipping the parts the server already has.
  Future<void> _streamParts(
    UploadSource file,
    int partSize,
    int totalParts,
    Set<int> done,
    Future<void> Function(int partNumber, Uint8List bytes) put,
  ) async {
    int expected(int n) => min(file.size, n * partSize) - (n - 1) * partSize;
    if (file.size == 0) {
      for (var n = 1; n <= totalParts; n++) {
        if (!done.contains(n)) await put(n, Uint8List(0));
      }
      return;
    }
    var partNumber = 1;
    var received = 0;
    final buffer = BytesBuilder(copy: true);
    await for (final chunk in file.openRead()) {
      var offset = 0;
      while (offset < chunk.length) {
        if (partNumber > totalParts) {
          throw CloudMediaException(
            'Upload source "${file.filename}" produced more than ${file.size} bytes',
          );
        }
        final want = expected(partNumber) - buffer.length;
        if (want <= 0) {
          throw CloudMediaException(
            'Upload session layout does not match the file size',
          );
        }
        final take = min(want, chunk.length - offset);
        buffer.add(
          offset == 0 && take == chunk.length
              ? chunk
              : chunk.sublist(offset, offset + take),
        );
        offset += take;
        received += take;
        if (buffer.length == expected(partNumber)) {
          final bytes = buffer.takeBytes();
          if (!done.contains(partNumber)) await put(partNumber, bytes);
          partNumber++;
        }
      }
    }
    if (partNumber <= totalParts) {
      throw CloudMediaException(
        'Upload source "${file.filename}" ended after $received of ${file.size} bytes',
      );
    }
  }

  Future<UploadPartResult> _uploadPart(
    String sessionId,
    int partNumber,
    List<int> bytes,
    _UploadTarget target,
  ) async {
    final json = await _transport.request(
      'PUT',
      '${target.sessionPath(sessionId)}/parts/$partNumber',
      body: RequestBody.bytes(bytes, 'application/octet-stream'),
      auth: target.auth,
      headers: {...target.headers, 'X-Part-Sha256': sha256Hex(bytes)},
    );
    return UploadPartResult.fromJson(asJsonMap(json));
  }

  /// `POST /upload/sessions`.
  Future<UploadSessionDto> createUploadSession(
    String filename,
    int size, {
    UploadOptions options = const UploadOptions(),
    int? partSize,
  }) async {
    final target = _targetFor(options);
    final json = await _transport.request(
      'POST',
      target.sessionsPath,
      body: RequestBody.json(
        uploadSessionBody(
          filename,
          size,
          options,
          partSize: partSize ?? options.partSize,
        ),
      ),
      auth: target.auth,
      headers: target.headers,
    );
    return UploadSessionDto.fromJson(asJsonMap(json));
  }

  /// `GET /upload/sessions/:id` (uploadedParts = resume point).
  Future<UploadSessionDto> getUploadSession(String sessionId) async {
    final target = _targetFor(const UploadOptions());
    return UploadSessionDto.fromJson(
      asJsonMap(
        await _transport.request(
          'GET',
          target.sessionPath(sessionId),
          auth: target.auth,
          headers: target.headers,
        ),
      ),
    );
  }

  /// `PUT /upload/sessions/:id/parts/:n` with raw bytes and `X-Part-Sha256`.
  Future<UploadPartResult> uploadPart(
    String sessionId,
    int partNumber,
    List<int> bytes,
  ) =>
      _uploadPart(
        sessionId,
        partNumber,
        bytes,
        _targetFor(const UploadOptions()),
      );

  /// `POST /upload/sessions/:id/complete`.
  Future<AssetDto> completeUploadSession(String sessionId) async {
    final target = _targetFor(const UploadOptions());
    return AssetDto.fromJson(
      asJsonMap(
        await _transport.request(
          'POST',
          '${target.sessionPath(sessionId)}/complete',
          auth: target.auth,
          headers: target.headers,
        ),
      ),
    );
  }

  /// `DELETE /upload/sessions/:id`: aborts and releases reserved quota.
  Future<void> abortUploadSession(String sessionId) async {
    final target = _targetFor(const UploadOptions());
    await _transport.request(
      'DELETE',
      target.sessionPath(sessionId),
      auth: target.auth,
      headers: target.headers,
    );
  }

  /// Uploads many files with bounded [concurrency] (each through [upload], so large files are
  /// resumable). Never throws for individual files: inspect [UploadResult.error].
  /// [optionsFor] returns per-file options merged over [options].
  Future<List<UploadResult>> uploadMany(
    List<UploadSource> files, {
    UploadOptions options = const UploadOptions(),
    int concurrency = 3,
    UploadOptions? Function(UploadSource file, int index)? optionsFor,
  }) async {
    final results = List<UploadResult?>.filled(files.length, null);
    await _runPool<int>(
      [for (var i = 0; i < files.length; i++) i],
      concurrency,
      (i) async {
        final file = files[i];
        final merged = options.merge(optionsFor?.call(file, i));
        final filename = merged.filename ?? file.filename;
        try {
          results[i] = UploadResult(
            filename: filename,
            asset: await upload(file, merged),
          );
        } catch (e) {
          results[i] = UploadResult(
            filename: filename,
            error: e is CloudMediaException
                ? e
                : CloudMediaException('$e', cause: e),
          );
        }
      },
    );
    return [for (final r in results) r!];
  }

  /// `POST /upload/bulk`: one request with many `files` parts (≤ 50, each below the
  /// single-request limit). Per-file outcomes come back in the results.
  Future<List<UploadResult>> uploadBulk(
    List<UploadSource> files, [
    UploadOptions options = const UploadOptions(),
  ]) async {
    final target = _targetFor(options);
    final multipart = MultipartBody(
      fields: uploadFormFields(options),
      files: [for (final f in files) MultipartFilePart('files', f)],
    );
    final json = await _transport.request(
      'POST',
      target.bulkPath,
      body: RequestBody.stream(
        () => multipart.open(),
        multipart.length,
        multipart.contentType,
      ),
      auth: target.auth,
      headers: target.headers,
    );
    final results = asJsonMap(json)['results'];
    return results is List
        ? [for (final r in results) UploadResult.fromJson(asJsonMap(r))]
        : <UploadResult>[];
  }

  /// `POST /upload/presigned`: a short-lived upload token for an app (call from your server).
  /// [expiresIn] is in seconds (the server accepts 30-3600). `header` defaults to
  /// `X-Upload-Token` and `uploadUrl` to `<apiBase>/upload` when the server omits them.
  Future<UploadTokenResponse> createUploadToken({
    String? projectId,
    String? folder,
    String? publicId,
    String? access,
    List<String>? tags,
    int? maxBytes,
    List<String>? allowedFormats,
    String? uploadPreset,
    int? expiresIn,
  }) async {
    final body = <String, Object?>{
      if (projectId != null) 'projectId': projectId,
      if (folder != null) 'folder': folder,
      if (publicId != null) 'publicId': publicId,
      if (access != null) 'access': access,
      if (tags != null) 'tags': tags,
      if (maxBytes != null) 'maxBytes': maxBytes,
      if (allowedFormats != null) 'allowedFormats': allowedFormats,
      if (uploadPreset != null) 'uploadPreset': uploadPreset,
      if (expiresIn != null) 'expiresIn': expiresIn,
    };
    final json = await _transport.request(
      'POST',
      '/upload/presigned',
      body: RequestBody.json(body),
    );
    return UploadTokenResponse.fromJson(json)
        .withDefaults(uploadUrl: '${_transport.apiBase}/upload');
  }

  /// Signs upload form fields (Cloudinary-style). SERVER-SIDE ONLY. Returns the fields plus
  /// `api_key`, `timestamp` and `signature`; send them with the file to `POST /upload`
  /// (`UploadOptions(signedParams: …)`).
  Map<String, String> signUploadParams([
    Map<String, Object?> params = const {},
    int? timestamp,
  ]) =>
      signing.signUploadParams(
        params,
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        timestamp: timestamp,
        now: _clock(),
      );

  // -------------------------------------------------------------------------------------------
  // Shortcuts
  // -------------------------------------------------------------------------------------------

  /// `GET /jobs/:id`.
  Future<JobDto> getJob(String id) => jobs.get(id);

  /// Polls a job until it is COMPLETED, FAILED or CANCELLED (see [JobsResource.wait]).
  Future<JobDto> waitForJob(
    String id, {
    Duration interval = const Duration(seconds: 1),
    Duration timeout = const Duration(minutes: 5),
    void Function(JobDto job)? onProgress,
  }) =>
      jobs.wait(
        id,
        interval: interval,
        timeout: timeout,
        onProgress: onProgress,
      );

  /// `GET /usage`.
  Future<Map<String, dynamic>> getUsage({String? projectId}) =>
      usage.get(projectId: projectId);
}
