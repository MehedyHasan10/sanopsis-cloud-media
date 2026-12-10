/// Response DTOs of the CloudMedia REST API (`/api/v1`).
///
/// Every DTO keeps the decoded JSON in [raw] so fields added by newer servers stay reachable.
/// Enum-like values (`category`, `access`, `status`) are plain strings for forward compatibility;
/// see [AssetCategory], [AssetAccess], [AssetStatus], [JobStatus].
library;

// -------------------------------------------------------------------------------------------
// Parsing helpers (lenient: wrong types fall back to defaults instead of throwing)
// -------------------------------------------------------------------------------------------

Map<String, dynamic> asJsonMap(Object? v) {
  if (v is Map<String, dynamic>) return v;
  if (v is Map) {
    return <String, dynamic>{
      for (final e in v.entries) e.key.toString(): e.value,
    };
  }
  return <String, dynamic>{};
}

String _str(Object? v, [String fallback = '']) =>
    v == null ? fallback : v.toString();
String? _strOrNull(Object? v) => v?.toString();

int _int(Object? v, [int fallback = 0]) => _intOrNull(v) ?? fallback;
int? _intOrNull(Object? v) {
  if (v is int) return v;
  if (v is num) return v.isFinite ? v.toInt() : null;
  if (v is String) return int.tryParse(v) ?? double.tryParse(v)?.toInt();
  return null;
}

double? _doubleOrNull(Object? v) {
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v);
  return null;
}

bool _bool(Object? v, [bool fallback = false]) => _boolOrNull(v) ?? fallback;
bool? _boolOrNull(Object? v) {
  if (v is bool) return v;
  if (v == 'true') return true;
  if (v == 'false') return false;
  return null;
}

List<String> _strList(Object? v) => v is List
    ? [
        for (final e in v)
          if (e != null) e.toString(),
      ]
    : const <String>[];
List<int> _intList(Object? v) => v is List
    ? [
        for (final e in v)
          if (_intOrNull(e) != null) _intOrNull(e)!,
      ]
    : const <int>[];
DateTime? _date(Object? v) => v is String ? DateTime.tryParse(v) : null;
Map<String, dynamic>? _mapOrNull(Object? v) => v is Map ? asJsonMap(v) : null;

// -------------------------------------------------------------------------------------------
// Enum-like constants
// -------------------------------------------------------------------------------------------

/// Values of `AssetDto.category`.
abstract final class AssetCategory {
  static const String image = 'IMAGE';
  static const String video = 'VIDEO';
  static const String audio = 'AUDIO';
  static const String document = 'DOCUMENT';
  static const String archive = 'ARCHIVE';
}

/// Values of `AssetDto.access` (and the `access` upload field).
abstract final class AssetAccess {
  static const String public = 'PUBLIC';
  static const String signed = 'SIGNED';
  static const String private = 'PRIVATE';
}

/// Values of `AssetDto.status`.
abstract final class AssetStatus {
  static const String uploading = 'UPLOADING';
  static const String scanning = 'SCANNING';
  static const String ready = 'READY';
  static const String quarantined = 'QUARANTINED';
  static const String failed = 'FAILED';
}

/// Values of `JobDto.status`.
abstract final class JobStatus {
  static const String queued = 'QUEUED';
  static const String active = 'ACTIVE';
  static const String completed = 'COMPLETED';
  static const String failed = 'FAILED';
  static const String cancelled = 'CANCELLED';

  /// States after which a job never changes again.
  static const Set<String> terminal = {completed, failed, cancelled};
}

// -------------------------------------------------------------------------------------------
// DTOs
// -------------------------------------------------------------------------------------------

/// A page of results: `{ items, total, page, pageSize, totalPages }`.
class Paginated<T> {
  Paginated({
    required this.items,
    required this.total,
    required this.page,
    required this.pageSize,
    required this.totalPages,
    Map<String, dynamic>? raw,
  }) : raw = raw ?? const {};

  factory Paginated.fromJson(
    Map<String, dynamic> json,
    T Function(Map<String, dynamic> item) itemFromJson,
  ) {
    final items = json['items'];
    return Paginated<T>(
      items: items is List
          ? [for (final item in items) itemFromJson(asJsonMap(item))]
          : <T>[],
      total: _int(json['total']),
      page: _int(json['page'], 1),
      pageSize: _int(json['pageSize']),
      totalPages: _int(json['totalPages']),
      raw: json,
    );
  }

  final List<T> items;
  final int total;
  final int page;
  final int pageSize;
  final int totalPages;
  final Map<String, dynamic> raw;

  bool get hasMore => page < totalPages && items.isNotEmpty;
}

/// Who uploaded an asset.
class AssetUploader {
  AssetUploader({required this.id, required this.email, this.name});

  factory AssetUploader.fromJson(Map<String, dynamic> json) => AssetUploader(
        id: _str(json['id']),
        email: _str(json['email']),
        name: _strOrNull(json['name']),
      );

  final String id;
  final String email;
  final String? name;
}

/// An asset (`GET /assets/:id`, upload results, …).
class AssetDto {
  AssetDto({
    required this.id,
    required this.projectId,
    required this.publicId,
    required this.filename,
    required this.originalFilename,
    required this.format,
    required this.extension,
    required this.mime,
    required this.category,
    required this.size,
    required this.sha256,
    this.width,
    this.height,
    this.duration,
    this.pages,
    this.frameRate,
    this.bitrate,
    this.videoCodec,
    this.audioCodec,
    this.hasAudio,
    this.metadata = const {},
    required this.status,
    required this.access,
    required this.version,
    this.tags = const [],
    this.aiTags = const [],
    this.title,
    this.description,
    this.altText,
    this.ocrText,
    this.moderationStatus,
    this.folderId,
    this.folderPath,
    this.blurhash,
    this.dominantColor,
    this.favorite = false,
    this.url,
    this.thumbnailUrl,
    this.uploadedBy,
    this.publishedAt,
    this.deletedAt,
    this.createdAt,
    this.updatedAt,
    this.raw = const {},
  });

  factory AssetDto.fromJson(Map<String, dynamic> json) {
    final uploader = _mapOrNull(json['uploadedBy']);
    return AssetDto(
      id: _str(json['id']),
      projectId: _str(json['projectId']),
      publicId: _str(json['publicId']),
      filename: _str(json['filename']),
      originalFilename: _str(json['originalFilename']),
      format: _str(json['format']),
      extension: _str(json['extension']),
      mime: _str(json['mime']),
      category: _str(json['category']),
      size: _int(json['size']),
      sha256: _str(json['sha256']),
      width: _intOrNull(json['width']),
      height: _intOrNull(json['height']),
      duration: _doubleOrNull(json['duration']),
      pages: _intOrNull(json['pages']),
      frameRate: _doubleOrNull(json['frameRate']),
      bitrate: _intOrNull(json['bitrate']),
      videoCodec: _strOrNull(json['videoCodec']),
      audioCodec: _strOrNull(json['audioCodec']),
      hasAudio: _boolOrNull(json['hasAudio']),
      metadata: _mapOrNull(json['metadata']) ?? const {},
      status: _str(json['status']),
      access: _str(json['access']),
      version: _int(json['version'], 1),
      tags: _strList(json['tags']),
      aiTags: _strList(json['aiTags']),
      title: _strOrNull(json['title']),
      description: _strOrNull(json['description']),
      altText: _strOrNull(json['altText']),
      ocrText: _strOrNull(json['ocrText']),
      moderationStatus: _strOrNull(json['moderationStatus']),
      folderId: _strOrNull(json['folderId']),
      folderPath: _strOrNull(json['folderPath']),
      blurhash: _strOrNull(json['blurhash']),
      dominantColor: _strOrNull(json['dominantColor']),
      favorite: _bool(json['favorite']),
      url: _strOrNull(json['url']),
      thumbnailUrl: _strOrNull(json['thumbnailUrl']),
      uploadedBy: uploader == null ? null : AssetUploader.fromJson(uploader),
      publishedAt: _date(json['publishedAt']),
      deletedAt: _date(json['deletedAt']),
      createdAt: _date(json['createdAt']),
      updatedAt: _date(json['updatedAt']),
      raw: json,
    );
  }

  final String id;
  final String projectId;
  final String publicId;
  final String filename;
  final String originalFilename;
  final String format;
  final String extension;
  final String mime;

  /// IMAGE, VIDEO, AUDIO, DOCUMENT or ARCHIVE.
  final String category;
  final int size;
  final String sha256;
  final int? width;
  final int? height;

  /// Seconds (audio / video).
  final double? duration;
  final int? pages;
  final double? frameRate;
  final int? bitrate;
  final String? videoCodec;
  final String? audioCodec;
  final bool? hasAudio;
  final Map<String, dynamic> metadata;

  /// UPLOADING, SCANNING, READY, QUARANTINED or FAILED.
  final String status;

  /// PUBLIC, SIGNED or PRIVATE.
  final String access;
  final int version;
  final List<String> tags;
  final List<String> aiTags;
  final String? title;
  final String? description;
  final String? altText;
  final String? ocrText;
  final String? moderationStatus;
  final String? folderId;
  final String? folderPath;
  final String? blurhash;
  final String? dominantColor;
  final bool favorite;

  /// Permanent public URL (PUBLIC + READY only).
  final String? url;

  /// Small preview URL (signed when the asset is not public).
  final String? thumbnailUrl;
  final AssetUploader? uploadedBy;
  final DateTime? publishedAt;
  final DateTime? deletedAt;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  /// The decoded JSON object.
  final Map<String, dynamic> raw;

  @override
  String toString() => 'AssetDto($id, $publicId, $category, $status)';
}

/// A folder.
class FolderDto {
  FolderDto({
    required this.id,
    required this.name,
    required this.path,
    this.parentId,
    this.assetCount = 0,
    this.childCount = 0,
    this.createdAt,
    this.raw = const {},
  });

  factory FolderDto.fromJson(Map<String, dynamic> json) => FolderDto(
        id: _str(json['id']),
        name: _str(json['name']),
        path: _str(json['path']),
        parentId: _strOrNull(json['parentId']),
        assetCount: _int(json['assetCount']),
        childCount: _int(json['childCount']),
        createdAt: _date(json['createdAt']),
        raw: json,
      );

  final String id;
  final String name;
  final String path;
  final String? parentId;
  final int assetCount;
  final int childCount;
  final DateTime? createdAt;
  final Map<String, dynamic> raw;
}

/// A background job (AI, video, eager transformations, …).
class JobDto {
  JobDto({
    required this.id,
    this.projectId,
    this.assetId,
    required this.type,
    required this.queue,
    required this.status,
    this.progress = 0,
    this.params = const {},
    this.result,
    this.error,
    this.attempts = 0,
    this.createdAt,
    this.startedAt,
    this.finishedAt,
    this.durationMs,
    this.raw = const {},
  });

  factory JobDto.fromJson(Map<String, dynamic> json) => JobDto(
        id: _str(json['id']),
        projectId: _strOrNull(json['projectId']),
        assetId: _strOrNull(json['assetId']),
        type: _str(json['type']),
        queue: _str(json['queue']),
        status: _str(json['status']),
        progress: json['progress'] is num ? json['progress'] as num : 0,
        params: _mapOrNull(json['params']) ?? const {},
        result: _mapOrNull(json['result']),
        error: _strOrNull(json['error']),
        attempts: _int(json['attempts']),
        createdAt: _date(json['createdAt']),
        startedAt: _date(json['startedAt']),
        finishedAt: _date(json['finishedAt']),
        durationMs: _intOrNull(json['durationMs']),
        raw: json,
      );

  final String id;
  final String? projectId;
  final String? assetId;
  final String type;
  final String queue;

  /// QUEUED, ACTIVE, COMPLETED, FAILED or CANCELLED.
  final String status;
  final num progress;
  final Map<String, dynamic> params;
  final Map<String, dynamic>? result;
  final String? error;
  final int attempts;
  final DateTime? createdAt;
  final DateTime? startedAt;
  final DateTime? finishedAt;
  final int? durationMs;
  final Map<String, dynamic> raw;

  /// True when the job is COMPLETED, FAILED or CANCELLED.
  bool get isTerminal => JobStatus.terminal.contains(status);

  @override
  String toString() => 'JobDto($id, $type, $status)';
}

/// A resumable upload session.
class UploadSessionDto {
  UploadSessionDto({
    required this.id,
    required this.assetId,
    required this.filename,
    required this.size,
    required this.partSize,
    required this.totalParts,
    this.uploadedParts = const [],
    required this.status,
    this.expiresAt,
    this.raw = const {},
  });

  factory UploadSessionDto.fromJson(Map<String, dynamic> json) =>
      UploadSessionDto(
        id: _str(json['id']),
        assetId: _str(json['assetId']),
        filename: _str(json['filename']),
        size: _int(json['size']),
        partSize: _int(json['partSize']),
        totalParts: _int(json['totalParts']),
        uploadedParts: _intList(json['uploadedParts']),
        status: _str(json['status']),
        expiresAt: _date(json['expiresAt']),
        raw: json,
      );

  final String id;
  final String assetId;
  final String filename;
  final int size;
  final int partSize;
  final int totalParts;

  /// Part numbers (1-based) already stored by the server: the resume point.
  final List<int> uploadedParts;

  /// ACTIVE, COMPLETED, ABORTED or EXPIRED.
  final String status;
  final DateTime? expiresAt;
  final Map<String, dynamic> raw;
}

/// Result of `PUT /upload/sessions/:id/parts/:n`.
class UploadPartResult {
  UploadPartResult({
    required this.partNumber,
    required this.etag,
    required this.size,
    this.raw = const {},
  });

  factory UploadPartResult.fromJson(Map<String, dynamic> json) =>
      UploadPartResult(
        partNumber: _int(json['partNumber']),
        etag: _str(json['etag']),
        size: _int(json['size']),
        raw: json,
      );

  final int partNumber;
  final String etag;
  final int size;
  final Map<String, dynamic> raw;
}

/// A revocable share link.
class ShareLinkDto {
  ShareLinkDto({
    required this.id,
    required this.url,
    required this.tokenPrefix,
    this.expiresAt,
    this.maxDownloads,
    this.downloadCount = 0,
    this.passwordProtected = false,
    this.allowDownload = true,
    this.revokedAt,
    this.createdAt,
    this.raw = const {},
  });

  factory ShareLinkDto.fromJson(Map<String, dynamic> json) => ShareLinkDto(
        id: _str(json['id']),
        url: _str(json['url']),
        tokenPrefix: _str(json['tokenPrefix']),
        expiresAt: _date(json['expiresAt']),
        maxDownloads: _intOrNull(json['maxDownloads']),
        downloadCount: _int(json['downloadCount']),
        passwordProtected: _bool(json['passwordProtected']),
        allowDownload: _bool(json['allowDownload'], true),
        revokedAt: _date(json['revokedAt']),
        createdAt: _date(json['createdAt']),
        raw: json,
      );

  final String id;
  final String url;
  final String tokenPrefix;
  final DateTime? expiresAt;
  final int? maxDownloads;
  final int downloadCount;
  final bool passwordProtected;
  final bool allowDownload;
  final DateTime? revokedAt;
  final DateTime? createdAt;
  final Map<String, dynamic> raw;
}

/// One stored version of an asset.
class AssetVersionDto {
  AssetVersionDto({
    required this.id,
    required this.version,
    required this.filename,
    required this.size,
    required this.sha256,
    required this.mime,
    required this.format,
    this.width,
    this.height,
    this.comment,
    this.current = false,
    this.createdAt,
    this.raw = const {},
  });

  factory AssetVersionDto.fromJson(Map<String, dynamic> json) =>
      AssetVersionDto(
        id: _str(json['id']),
        version: _int(json['version']),
        filename: _str(json['filename']),
        size: _int(json['size']),
        sha256: _str(json['sha256']),
        mime: _str(json['mime']),
        format: _str(json['format']),
        width: _intOrNull(json['width']),
        height: _intOrNull(json['height']),
        comment: _strOrNull(json['comment']),
        current: _bool(json['current']),
        createdAt: _date(json['createdAt']),
        raw: json,
      );

  final String id;
  final int version;
  final String filename;
  final int size;
  final String sha256;
  final String mime;
  final String format;
  final int? width;
  final int? height;
  final String? comment;
  final bool current;
  final DateTime? createdAt;
  final Map<String, dynamic> raw;
}

/// Response of `POST /upload/presigned` (also what your backend hands to apps).
class UploadTokenResponse {
  UploadTokenResponse({
    required this.token,
    this.expiresAt,
    this.uploadUrl,
    this.header = defaultHeader,
    this.projectId,
    Map<String, dynamic>? raw,
  }) : raw = raw ?? const {};

  /// Header that carries the token unless the server says otherwise.
  static const String defaultHeader = 'X-Upload-Token';

  /// Parses `{ token, expiresAt, uploadUrl?, header?, projectId? }`. A bare JSON string is
  /// accepted as the token.
  factory UploadTokenResponse.fromJson(Object? json) {
    if (json is String) return UploadTokenResponse(token: json);
    final m = asJsonMap(json);
    final header = _strOrNull(m['header']);
    final uploadUrl = _strOrNull(m['uploadUrl']);
    return UploadTokenResponse(
      token: _str(m['token']),
      expiresAt: _date(m['expiresAt']),
      uploadUrl: uploadUrl == null || uploadUrl.isEmpty ? null : uploadUrl,
      header: header == null || header.isEmpty ? defaultHeader : header,
      projectId: _strOrNull(m['projectId']),
      raw: m,
    );
  }

  /// The upload token (send it as [header]).
  final String token;
  final DateTime? expiresAt;

  /// Absolute URL to POST the multipart form to (`<apiBase>/upload` when the server omits it).
  final String? uploadUrl;

  /// Header name carrying the token (normally `X-Upload-Token`).
  final String header;
  final String? projectId;
  final Map<String, dynamic> raw;

  /// Copy with defaults filled in.
  UploadTokenResponse withDefaults({String? uploadUrl}) => UploadTokenResponse(
        token: token,
        expiresAt: expiresAt,
        uploadUrl: this.uploadUrl ?? uploadUrl,
        header: header,
        projectId: projectId,
        raw: raw,
      );

  /// JSON for handing the token to an app (e.g. from a Dart backend).
  Map<String, dynamic> toJson() => {
        ...raw,
        'token': token,
        if (expiresAt != null)
          'expiresAt': expiresAt!.toUtc().toIso8601String(),
        if (uploadUrl != null) 'uploadUrl': uploadUrl,
        'header': header,
        if (projectId != null) 'projectId': projectId,
      };
}

/// Response of `POST /assets/:id/signed-url`.
class SignedUrlResponse {
  SignedUrlResponse({required this.url, this.expiresAt, this.raw = const {}});

  factory SignedUrlResponse.fromJson(Map<String, dynamic> json) =>
      SignedUrlResponse(
        url: _str(json['url']),
        expiresAt: _date(json['expiresAt']),
        raw: json,
      );

  final String url;
  final DateTime? expiresAt;
  final Map<String, dynamic> raw;
}

/// Response of `POST /assets/:id/transform`.
class TransformResult {
  TransformResult({
    required this.url,
    required this.size,
    this.width,
    this.height,
    required this.format,
    this.cached = false,
    this.raw = const {},
  });

  factory TransformResult.fromJson(Map<String, dynamic> json) =>
      TransformResult(
        url: _str(json['url']),
        size: _int(json['size']),
        width: _intOrNull(json['width']),
        height: _intOrNull(json['height']),
        format: _str(json['format']),
        cached: _bool(json['cached']),
        raw: json,
      );

  final String url;
  final int size;
  final int? width;
  final int? height;
  final String format;
  final bool cached;
  final Map<String, dynamic> raw;
}

/// Response of `GET /assets/:id/embed`.
class EmbedDto {
  EmbedDto({
    required this.url,
    required this.html,
    required this.markdown,
    required this.srcset,
    this.raw = const {},
  });

  factory EmbedDto.fromJson(Map<String, dynamic> json) => EmbedDto(
        url: _str(json['url']),
        html: _str(json['html']),
        markdown: _str(json['markdown']),
        srcset: _str(json['srcset']),
        raw: json,
      );

  final String url;
  final String html;
  final String markdown;
  final String srcset;
  final Map<String, dynamic> raw;
}

/// Response of `POST /assets/bulk`.
class BulkActionResult {
  BulkActionResult({
    this.succeeded = const [],
    this.failed = const [],
    this.raw = const {},
  });

  factory BulkActionResult.fromJson(Map<String, dynamic> json) =>
      BulkActionResult(
        succeeded: _strList(json['succeeded']),
        failed: json['failed'] is List
            ? List<Object?>.from(json['failed'] as List)
            : const [],
        raw: json,
      );

  /// Ids that succeeded.
  final List<String> succeeded;

  /// `{id, error?, message?}` maps or plain id strings.
  final List<Object?> failed;
  final Map<String, dynamic> raw;
}

/// A webhook delivery: `{ id, event, createdAt, projectId, data }`.
class WebhookEvent {
  WebhookEvent({
    required this.id,
    required this.event,
    this.createdAt,
    this.projectId,
    this.data,
    this.raw = const {},
  });

  factory WebhookEvent.fromJson(Map<dynamic, dynamic> json) {
    final m = asJsonMap(json);
    return WebhookEvent(
      id: _str(m['id']),
      event: _str(m['event']),
      createdAt: _date(m['createdAt']),
      projectId: _strOrNull(m['projectId']),
      data: m['data'],
      raw: m,
    );
  }

  final String id;

  /// Event name, e.g. `asset.uploaded`.
  final String event;
  final DateTime? createdAt;
  final String? projectId;

  /// Event payload (usually a JSON object).
  final Object? data;

  /// The decoded JSON body.
  final Map<String, dynamic> raw;

  /// [data] as a map (empty when it is not an object).
  Map<String, dynamic> get dataMap => asJsonMap(data);
}
