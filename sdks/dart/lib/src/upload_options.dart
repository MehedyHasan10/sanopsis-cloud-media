/// Upload options, progress and per-file results.
library;

import 'errors.dart';
import 'models.dart';
import 'signing.dart';
import 'transformation.dart';

/// Default size above which `upload()` switches to a resumable session (32 MiB).
const int defaultChunkThreshold = 32 * 1024 * 1024;

/// Upload progress.
class UploadProgress {
  const UploadProgress(this.loaded, this.total);

  /// Bytes sent (or confirmed by the server for resumable uploads).
  final int loaded;

  /// Total bytes.
  final int total;

  /// 0..1
  double get ratio => total <= 0
      ? (loaded > 0 ? 1 : 0)
      : (loaded >= total ? 1 : loaded / total);

  @override
  String toString() => 'UploadProgress($loaded/$total)';
}

/// Options for `upload()`, `uploadResumable()`, `uploadMany()`, `uploadWithToken()`.
///
/// Form fields are sent in this order (only when set): projectId, folder, publicId, access,
/// tags (comma list), title, description, altText, uploadPreset, overwrite, useFilename,
/// uniqueFilename, eager (`;`-joined), wait — followed by the file part.
class UploadOptions {
  const UploadOptions({
    this.projectId,
    this.folder,
    this.publicId,
    this.access,
    this.tags,
    this.title,
    this.description,
    this.altText,
    this.uploadPreset,
    this.overwrite,
    this.useFilename,
    this.uniqueFilename,
    this.eager,
    this.wait,
    this.filename,
    this.contentType,
    this.resumable,
    this.chunkThreshold,
    this.partSize,
    this.partConcurrency,
    this.sessionId,
    this.onSession,
    this.onProgress,
    this.uploadToken,
    this.signedParams,
  });

  final String? projectId;

  /// Folder path, e.g. `products/shoes`.
  final String? folder;
  final String? publicId;

  /// PUBLIC, SIGNED or PRIVATE (see [AssetAccess]).
  final String? access;
  final List<String>? tags;
  final String? title;
  final String? description;
  final String? altText;
  final String? uploadPreset;
  final bool? overwrite;
  final bool? useFilename;
  final bool? uniqueFilename;

  /// Eager transformations: strings, option maps or [TransformationOptions] (sent `;`-joined).
  final List<Object>? eager;

  /// Wait for the malware scan before responding (server default true).
  final bool? wait;

  /// Overrides the source's filename.
  final String? filename;

  /// Overrides the source's content type.
  final String? contentType;

  /// Force (true) or forbid (false) a resumable session; default: size > chunkThreshold.
  final bool? resumable;

  /// Size above which uploads are resumable (default: client config, 32 MiB).
  final int? chunkThreshold;

  /// Preferred part size for new sessions (the server may adjust it).
  final int? partSize;

  /// Parallel part uploads (default: client config, 3).
  final int? partConcurrency;

  /// Resume this session instead of creating one.
  final String? sessionId;

  /// Called once the resumable session exists: persist `session.id` to resume after a crash.
  final void Function(UploadSessionDto session)? onSession;

  /// Progress callback.
  final void Function(UploadProgress progress)? onProgress;

  /// Upload with this token (`X-Upload-Token`) instead of API credentials.
  final String? uploadToken;

  /// Pre-signed form fields (`api_key`, `timestamp`, `signature`, …) from `signUploadParams` on
  /// your server; sent instead of the fields above, without an Authorization header.
  final Map<String, String>? signedParams;

  /// A copy where every non-null value of [other] wins.
  UploadOptions merge(UploadOptions? other) {
    if (other == null) return this;
    return UploadOptions(
      projectId: other.projectId ?? projectId,
      folder: other.folder ?? folder,
      publicId: other.publicId ?? publicId,
      access: other.access ?? access,
      tags: other.tags ?? tags,
      title: other.title ?? title,
      description: other.description ?? description,
      altText: other.altText ?? altText,
      uploadPreset: other.uploadPreset ?? uploadPreset,
      overwrite: other.overwrite ?? overwrite,
      useFilename: other.useFilename ?? useFilename,
      uniqueFilename: other.uniqueFilename ?? uniqueFilename,
      eager: other.eager ?? eager,
      wait: other.wait ?? wait,
      filename: other.filename ?? filename,
      contentType: other.contentType ?? contentType,
      resumable: other.resumable ?? resumable,
      chunkThreshold: other.chunkThreshold ?? chunkThreshold,
      partSize: other.partSize ?? partSize,
      partConcurrency: other.partConcurrency ?? partConcurrency,
      sessionId: other.sessionId ?? sessionId,
      onSession: other.onSession ?? onSession,
      onProgress: other.onProgress ?? onProgress,
      uploadToken: other.uploadToken ?? uploadToken,
      signedParams: other.signedParams ?? signedParams,
    );
  }
}

String? _eagerValue(List<Object>? eager) {
  if (eager == null) return null;
  return eager.map(buildTransformation).where((s) => s.isNotEmpty).join(';');
}

/// Multipart field values, in the stable order every SDK uses. Fields precede the file part.
List<MapEntry<String, String>> uploadFormFields(UploadOptions options) {
  final raw = <MapEntry<String, Object?>>[
    MapEntry('projectId', options.projectId),
    MapEntry('folder', options.folder),
    MapEntry('publicId', options.publicId),
    MapEntry('access', options.access),
    MapEntry('tags', options.tags),
    MapEntry('title', options.title),
    MapEntry('description', options.description),
    MapEntry('altText', options.altText),
    MapEntry('uploadPreset', options.uploadPreset),
    MapEntry('overwrite', options.overwrite),
    MapEntry('useFilename', options.useFilename),
    MapEntry('uniqueFilename', options.uniqueFilename),
    MapEntry('eager', _eagerValue(options.eager)),
    MapEntry('wait', options.wait),
  ];
  final out = <MapEntry<String, String>>[];
  for (final e in raw) {
    final s = formValue(e.value);
    if (s != null && s.isNotEmpty) out.add(MapEntry(e.key, s));
  }
  return out;
}

/// JSON body of `POST /upload/sessions` (tags / eager stay arrays).
Map<String, Object?> uploadSessionBody(
  String filename,
  int size,
  UploadOptions o, {
  int? partSize,
}) {
  final body = <String, Object?>{'filename': filename, 'size': size};
  if (partSize != null && partSize > 0) body['partSize'] = partSize;
  final fields = <String, Object?>{
    'projectId': o.projectId,
    'folder': o.folder,
    'publicId': o.publicId,
    'access': o.access,
    'tags': o.tags,
    'title': o.title,
    'description': o.description,
    'altText': o.altText,
    'uploadPreset': o.uploadPreset,
    'overwrite': o.overwrite,
    'useFilename': o.useFilename,
    'uniqueFilename': o.uniqueFilename,
    'eager': o.eager?.map(buildTransformation).toList(),
    'wait': o.wait,
  };
  fields.forEach((k, v) {
    if (v != null) body[k] = v;
  });
  return body;
}

/// Outcome of one file in `uploadMany()` / `uploadBulk()`. Never thrown: inspect [error].
class UploadResult {
  UploadResult({required this.filename, this.asset, this.error});

  factory UploadResult.fromJson(Map<String, dynamic> json) {
    final asset = json['asset'];
    final error = json['error'];
    CloudMediaException? exception;
    if (error is Map) {
      final e = asJsonMap(error);
      exception = CloudMediaException(
        '${e['message'] ?? e['error'] ?? 'Upload failed'}',
        statusCode: e['statusCode'] is int ? e['statusCode'] as int : 0,
        requestId: e['requestId']?.toString(),
        details: e,
      );
    } else if (error != null) {
      exception = CloudMediaException(error.toString());
    }
    return UploadResult(
      filename: '${json['filename'] ?? ''}',
      asset: asset is Map ? AssetDto.fromJson(asJsonMap(asset)) : null,
      error: exception,
    );
  }

  final String filename;
  final AssetDto? asset;
  final CloudMediaException? error;

  bool get ok => error == null && asset != null;

  @override
  String toString() => ok
      ? 'UploadResult($filename → ${asset!.id})'
      : 'UploadResult($filename: $error)';
}
