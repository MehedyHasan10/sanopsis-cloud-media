part of 'client.dart';

String _id(String value) => Uri.encodeComponent(value);

List<T> _listOf<T>(
  Object? json,
  T Function(Map<String, dynamic> item) fromJson,
) =>
    json is List ? [for (final item in json) fromJson(asJsonMap(item))] : <T>[];

Map<String, Object?> _compact(Map<String, Object?> m) => {
      for (final e in m.entries)
        if (e.value != null) e.key: e.value,
    };

/// Filters for `GET /assets`.
class AssetListParams {
  const AssetListParams({
    this.projectId,
    this.q,
    this.category,
    this.folderId,
    this.folder,
    this.recursive,
    this.tags,
    this.access,
    this.status,
    this.favorite,
    this.trash,
    this.format,
    this.from,
    this.to,
    this.sort,
    this.order,
    this.page,
    this.pageSize,
  });

  final String? projectId;

  /// Full-text search.
  final String? q;

  /// IMAGE, VIDEO, AUDIO, DOCUMENT or ARCHIVE.
  final String? category;
  final String? folderId;

  /// Folder path.
  final String? folder;
  final bool? recursive;
  final List<String>? tags;
  final String? access;
  final String? status;
  final bool? favorite;

  /// List the recycle bin.
  final bool? trash;
  final String? format;
  final DateTime? from;
  final DateTime? to;

  /// createdAt, filename, size or updatedAt.
  final String? sort;

  /// asc or desc.
  final String? order;

  /// 1-based page.
  final int? page;

  /// Page size (≤ 200).
  final int? pageSize;

  /// Query parameters (null values are skipped when encoded).
  Map<String, Object?> toQuery() => {
        'projectId': projectId,
        'q': q,
        'category': category,
        'folderId': folderId,
        'folder': folder,
        'recursive': recursive,
        'tags': tags,
        'access': access,
        'status': status,
        'favorite': favorite,
        'trash': trash,
        'format': format,
        'from': from,
        'to': to,
        'sort': sort,
        'order': order,
        'page': page,
        'pageSize': pageSize,
      };

  /// A copy with another page / page size.
  AssetListParams copyWith({int? page, int? pageSize}) => AssetListParams(
        projectId: projectId,
        q: q,
        category: category,
        folderId: folderId,
        folder: folder,
        recursive: recursive,
        tags: tags,
        access: access,
        status: status,
        favorite: favorite,
        trash: trash,
        format: format,
        from: from,
        to: to,
        sort: sort,
        order: order,
        page: page ?? this.page,
        pageSize: pageSize ?? this.pageSize,
      );
}

/// Bulk actions of `POST /assets/bulk`.
abstract final class BulkAction {
  static const String delete = 'delete';
  static const String restore = 'restore';
  static const String purge = 'purge';
  static const String move = 'move';
  static const String copy = 'copy';
  static const String publish = 'publish';
  static const String unpublish = 'unpublish';
  static const String tag = 'tag';
  static const String untag = 'untag';
  static const String favorite = 'favorite';
  static const String unfavorite = 'unfavorite';
}

/// `/assets` endpoints.
class AssetsResource {
  AssetsResource._(this._client);

  final CloudMedia _client;
  HttpTransport get _http => _client._transport;

  /// `GET /assets`.
  Future<Paginated<AssetDto>> list([
    AssetListParams params = const AssetListParams(),
  ]) async {
    final json = await _http.request('GET', '/assets', query: params.toQuery());
    return Paginated<AssetDto>.fromJson(asJsonMap(json), AssetDto.fromJson);
  }

  /// Every matching asset, fetching pages lazily (default page size 100) until
  /// `page >= totalPages` or a page is empty.
  Stream<AssetDto> iterate([
    AssetListParams params = const AssetListParams(),
  ]) async* {
    var page = params.page ?? 1;
    final pageSize = params.pageSize ?? 100;
    while (true) {
      final result = await list(
        params.copyWith(page: page, pageSize: pageSize),
      );
      for (final item in result.items) {
        yield item;
      }
      if (page >= result.totalPages || result.items.isEmpty) return;
      page += 1;
    }
  }

  /// Collects every matching asset (careful with very large libraries).
  Future<List<AssetDto>> listAll([
    AssetListParams params = const AssetListParams(),
  ]) =>
      iterate(params).toList();

  /// `GET /assets/:id`.
  Future<AssetDto> get(String assetId) async => AssetDto.fromJson(
        asJsonMap(await _http.request('GET', '/assets/${_id(assetId)}')),
      );

  /// `PATCH /assets/:id`: rename / move / re-id / retag / edit metadata / change access.
  /// Keys: filename, publicId, folderId (null = root), tags, title, description, altText, access.
  /// A null value clears the field.
  Future<AssetDto> update(String assetId, Map<String, Object?> changes) async =>
      AssetDto.fromJson(
        asJsonMap(
          await _http.request(
            'PATCH',
            '/assets/${_id(assetId)}',
            body: RequestBody.json(changes),
          ),
        ),
      );

  Future<AssetDto> rename(String assetId, String filename) =>
      update(assetId, {'filename': filename});

  /// Moves to [folderId] (null = root).
  Future<AssetDto> move(String assetId, String? folderId) =>
      update(assetId, {'folderId': folderId});

  Future<AssetDto> setTags(String assetId, List<String> tags) =>
      update(assetId, {'tags': tags});

  /// Moves the asset to the recycle bin.
  Future<void> delete(String assetId) async {
    await _http.request('DELETE', '/assets/${_id(assetId)}');
  }

  /// Permanently deletes (`DELETE /assets/:id?permanent=true`).
  Future<void> purge(String assetId) async {
    await _http.request(
      'DELETE',
      '/assets/${_id(assetId)}',
      query: {'permanent': true},
    );
  }

  /// Restores from the recycle bin.
  Future<AssetDto> restore(String assetId) => _post(assetId, 'restore');

  /// Access PRIVATE → PUBLIC.
  Future<AssetDto> publish(String assetId) => _post(assetId, 'publish');

  /// Access PUBLIC → PRIVATE (purges CDN / cache).
  Future<AssetDto> unpublish(String assetId) => _post(assetId, 'unpublish');

  Future<AssetDto> _post(String assetId, String action) async =>
      AssetDto.fromJson(
        asJsonMap(
          await _http.request('POST', '/assets/${_id(assetId)}/$action'),
        ),
      );

  /// `POST /assets/:id/share`: a revocable share link. [expiresIn] in seconds.
  Future<ShareLinkDto> share(
    String assetId, {
    int? expiresIn,
    int? maxDownloads,
    String? password,
    bool? allowDownload,
  }) async {
    final body = _compact({
      'expiresIn': expiresIn,
      'maxDownloads': maxDownloads,
      'password': password,
      'allowDownload': allowDownload,
    });
    return ShareLinkDto.fromJson(
      asJsonMap(
        await _http.request(
          'POST',
          '/assets/${_id(assetId)}/share',
          body: RequestBody.json(body),
        ),
      ),
    );
  }

  /// `GET /assets/:id/shares`.
  Future<List<ShareLinkDto>> listShares(String assetId) async => _listOf(
        await _http.request('GET', '/assets/${_id(assetId)}/shares'),
        ShareLinkDto.fromJson,
      );

  /// `DELETE /shares/:shareId`.
  Future<void> revokeShare(String shareId) async {
    await _http.request('DELETE', '/shares/${_id(shareId)}');
  }

  /// Server-issued signed URL (`POST /assets/:id/signed-url`). [expiresIn] in seconds. For local
  /// signing use `CloudMedia.signedUrl()`.
  Future<SignedUrlResponse> signedUrl(
    String assetId, {
    int? expiresIn,
    Object? transformation,
  }) async {
    final body = <String, Object?>{
      if (expiresIn != null) 'expiresIn': expiresIn,
      if (transformation != null)
        'transformation': buildTransformation(transformation),
    };
    return SignedUrlResponse.fromJson(
      asJsonMap(
        await _http.request(
          'POST',
          '/assets/${_id(assetId)}/signed-url',
          body: RequestBody.json(body),
        ),
      ),
    );
  }

  /// Renders (and caches) a derivative: `POST /assets/:id/transform`.
  Future<TransformResult> transform(
    String assetId,
    Object transformation,
  ) async =>
      TransformResult.fromJson(
        asJsonMap(
          await _http.request(
            'POST',
            '/assets/${_id(assetId)}/transform',
            body: RequestBody.json({
              'transformation': buildTransformation(transformation),
            }),
          ),
        ),
      );

  /// `GET /assets/:id/versions`.
  Future<List<AssetVersionDto>> versions(String assetId) async => _listOf(
        await _http.request('GET', '/assets/${_id(assetId)}/versions'),
        AssetVersionDto.fromJson,
      );

  /// Makes an old version current (as a new version).
  Future<AssetDto> restoreVersion(String assetId, int version) async =>
      AssetDto.fromJson(
        asJsonMap(
          await _http.request(
            'POST',
            '/assets/${_id(assetId)}/versions/$version/restore',
          ),
        ),
      );

  /// Replaces the file content (`PUT /assets/:id/file`, multipart: comment, then file), keeping
  /// the public URL; creates a version.
  Future<AssetDto> replaceFile(
    String assetId,
    UploadSource file, {
    String? comment,
    String? filename,
    String? contentType,
  }) async {
    final multipart = MultipartBody(
      fields: [
        if (comment != null && comment.isNotEmpty) MapEntry('comment', comment),
      ],
      files: [
        MultipartFilePart(
          'file',
          file.withName(filename: filename, contentType: contentType),
        ),
      ],
    );
    final json = await _http.request(
      'PUT',
      '/assets/${_id(assetId)}/file',
      body: RequestBody.stream(
        () => multipart.open(),
        multipart.length,
        multipart.contentType,
      ),
    );
    return AssetDto.fromJson(asJsonMap(json));
  }

  /// `POST /assets/:id/copy`.
  Future<AssetDto> copy(
    String assetId, {
    String? folderId,
    String? publicId,
  }) async =>
      AssetDto.fromJson(
        asJsonMap(
          await _http.request(
            'POST',
            '/assets/${_id(assetId)}/copy',
            body: RequestBody.json(
              _compact({'folderId': folderId, 'publicId': publicId}),
            ),
          ),
        ),
      );

  /// Marks as favorite for the current user.
  Future<void> favorite(String assetId) async {
    await _http.request('POST', '/assets/${_id(assetId)}/favorite');
  }

  Future<void> unfavorite(String assetId) async {
    await _http.request('DELETE', '/assets/${_id(assetId)}/favorite');
  }

  /// `GET /assets/:id/embed`: `{ url, html, markdown, srcset }`.
  Future<EmbedDto> embed(String assetId) async => EmbedDto.fromJson(
        asJsonMap(await _http.request('GET', '/assets/${_id(assetId)}/embed')),
      );

  /// Generated derivatives (thumbnails, posters, HLS, pages, …).
  Future<List<dynamic>> derivatives(String assetId) async {
    final json = await _http.request(
      'GET',
      '/assets/${_id(assetId)}/derivatives',
    );
    return json is List ? json : const [];
  }

  /// Queues AI operations (`tag`, `caption`, `ocr`, `moderate`, `embed`, `remove_background`,
  /// `quality`, `detect`).
  Future<JobDto> analyze(String assetId, List<String> operations) async =>
      JobDto.fromJson(
        asJsonMap(
          await _http.request(
            'POST',
            '/assets/${_id(assetId)}/ai',
            body: RequestBody.json({'operations': operations}),
          ),
        ),
      );

  /// Queues a video job (`transcode`, `hls`, `thumbnails`, `extract_audio`).
  Future<JobDto> processVideo(
    String assetId,
    String operation, [
    Map<String, Object?> options = const {},
  ]) async =>
      JobDto.fromJson(
        asJsonMap(
          await _http.request(
            'POST',
            '/assets/${_id(assetId)}/video',
            body: RequestBody.json({...options, 'operation': operation}),
          ),
        ),
      );

  /// `POST /assets/bulk` (see [BulkAction]).
  Future<BulkActionResult> bulk(
    String action,
    List<String> ids, {
    String? folderId,
    List<String>? tags,
  }) async {
    final body = <String, Object?>{
      'action': action,
      'ids': ids,
      if (folderId != null) 'folderId': folderId,
      if (tags != null) 'tags': tags,
    };
    return BulkActionResult.fromJson(
      asJsonMap(
        await _http.request(
          'POST',
          '/assets/bulk',
          body: RequestBody.json(body),
        ),
      ),
    );
  }

  /// Original bytes (`GET /assets/:id/download`).
  Future<Uint8List> download(String assetId) =>
      _http.requestBytes('GET', '/assets/${_id(assetId)}/download');

  /// Streaming download (the status is checked before the stream is returned).
  Future<Stream<List<int>>> downloadStream(String assetId) async =>
      (await _http.send('GET', '/assets/${_id(assetId)}/download')).stream;

  /// Streams the original to [path] (dart:io only).
  Future<void> downloadToFile(String assetId, String path) async =>
      platform.writeStreamToFile(await downloadStream(assetId), path);

  /// ZIP of several assets (`POST /assets/bulk/download`).
  Future<Uint8List> bulkDownload(List<String> ids) => _http.requestBytes(
        'POST',
        '/assets/bulk/download',
        body: RequestBody.json({'ids': ids}),
      );

  /// Streaming ZIP of several assets.
  Future<Stream<List<int>>> bulkDownloadStream(List<String> ids) async =>
      (await _http.send(
        'POST',
        '/assets/bulk/download',
        body: RequestBody.json({'ids': ids}),
      ))
          .stream;

  /// Groups of assets sharing a SHA-256.
  Future<List<dynamic>> duplicates({String? projectId}) async {
    final json = await _http.request(
      'GET',
      '/assets/duplicates',
      query: {'projectId': projectId},
    );
    return json is List ? json : const [];
  }

  /// `GET /tags`: `[{tag, count}]`.
  Future<List<Map<String, dynamic>>> tags({String? projectId}) async => _listOf(
        await _http.request('GET', '/tags', query: {'projectId': projectId}),
        (m) => m,
      );
}

/// `/folders` endpoints.
class FoldersResource {
  FoldersResource._(this._client);

  final CloudMedia _client;
  HttpTransport get _http => _client._transport;

  /// `GET /folders` (`parentId: 'root'` for top level; omit for all folders).
  Future<List<FolderDto>> list({String? projectId, String? parentId}) async =>
      _listOf(
        await _http.request(
          'GET',
          '/folders',
          query: {'projectId': projectId, 'parentId': parentId},
        ),
        FolderDto.fromJson,
      );

  /// `POST /folders`: `name` (+ `parentId`) or a `path` like `a/b/c` (creates intermediate folders).
  Future<FolderDto> create({
    String? projectId,
    String? name,
    String? parentId,
    String? path,
  }) async {
    if ((name == null || name.isEmpty) && (path == null || path.isEmpty)) {
      throw ArgumentError('folders.create needs a name or a path');
    }
    final body = _compact({
      'projectId': projectId,
      'name': name,
      'parentId': parentId,
      'path': path,
    });
    return FolderDto.fromJson(
      asJsonMap(
        await _http.request('POST', '/folders', body: RequestBody.json(body)),
      ),
    );
  }

  /// `PATCH /folders/:id` with `name` and/or `parentId` (null = move to the root).
  Future<FolderDto> update(
    String folderId,
    Map<String, Object?> changes,
  ) async =>
      FolderDto.fromJson(
        asJsonMap(
          await _http.request(
            'PATCH',
            '/folders/${_id(folderId)}',
            body: RequestBody.json(changes),
          ),
        ),
      );

  Future<FolderDto> rename(String folderId, String name) =>
      update(folderId, {'name': name});

  /// Moves under [parentId] (null = root).
  Future<FolderDto> move(String folderId, String? parentId) =>
      update(folderId, {'parentId': parentId});

  /// Deletes the folder; contained assets go to the recycle bin.
  Future<void> delete(String folderId) async {
    await _http.request('DELETE', '/folders/${_id(folderId)}');
  }
}

/// `/jobs` endpoints.
class JobsResource {
  JobsResource._(this._client);

  final CloudMedia _client;
  HttpTransport get _http => _client._transport;

  /// `GET /jobs`.
  Future<Paginated<JobDto>> list({
    String? projectId,
    String? status,
    String? type,
    int? page,
    int? pageSize,
  }) async {
    final json = await _http.request(
      'GET',
      '/jobs',
      query: {
        'projectId': projectId,
        'status': status,
        'type': type,
        'page': page,
        'pageSize': pageSize,
      },
    );
    return Paginated<JobDto>.fromJson(asJsonMap(json), JobDto.fromJson);
  }

  /// `GET /jobs/:id`.
  Future<JobDto> get(String jobId) async => JobDto.fromJson(
        asJsonMap(await _http.request('GET', '/jobs/${_id(jobId)}')),
      );

  /// `POST /jobs/:id/retry`.
  Future<JobDto> retry(String jobId) async => JobDto.fromJson(
        asJsonMap(await _http.request('POST', '/jobs/${_id(jobId)}/retry')),
      );

  /// `POST /jobs/:id/cancel`.
  Future<JobDto> cancel(String jobId) async => JobDto.fromJson(
        asJsonMap(await _http.request('POST', '/jobs/${_id(jobId)}/cancel')),
      );

  /// Polls every [interval] until the job is COMPLETED, FAILED or CANCELLED and returns it.
  /// Throws [TimeoutException] (with `details: {'job': …}`) after [timeout].
  Future<JobDto> wait(
    String jobId, {
    Duration interval = const Duration(seconds: 1),
    Duration timeout = const Duration(minutes: 5),
    void Function(JobDto job)? onProgress,
  }) async {
    final deadline = _client._clock().add(timeout);
    while (true) {
      final job = await get(jobId);
      onProgress?.call(job);
      if (job.isTerminal) return job;
      if (_client._clock().add(interval).isAfter(deadline)) {
        throw TimeoutException(
          'Timed out waiting for job $jobId (status ${job.status})',
          details: {'job': job.raw},
        );
      }
      await _client._sleep(interval);
    }
  }
}

/// `/usage` endpoint.
class UsageResource {
  UsageResource._(this._client);

  final CloudMedia _client;
  HttpTransport get _http => _client._transport;

  /// `GET /usage`: storage / bandwidth / quota / category totals (server-defined shape).
  Future<Map<String, dynamic>> get({String? projectId}) async => asJsonMap(
        await _http.request('GET', '/usage', query: {'projectId': projectId}),
      );
}
