/// Upload inputs.
library;

import 'dart:typed_data';

import 'errors.dart';
import 'mime.dart';
import 'platform/platform.dart' as platform;

/// Something that can be uploaded: bytes, a re-openable stream, or (dart:io only) a file path.
///
/// ```dart
/// UploadSource.bytes(bytes, 'photo.jpg');
/// UploadSource.stream(() => file.openRead(), await file.length(), 'video.mp4');
/// UploadSource.path('/tmp/video.mp4');          // servers, CLIs, Flutter mobile/desktop
/// ```
///
/// Sources must be re-readable: retries and resumable uploads read them again. Resumable
/// uploads read parts by range ([readRange]) when [supportsRangeReads] is true (bytes, paths,
/// streams created with `openRange`); otherwise the stream is read once, sequentially.
///
/// Implement this class to adapt other inputs (for example `XFile` from `package:cross_file`).
abstract class UploadSource {
  const UploadSource();

  /// In-memory bytes.
  factory UploadSource.bytes(
    List<int> bytes,
    String filename, {
    String? contentType,
  }) =>
      _BytesUploadSource(
        bytes is Uint8List ? bytes : Uint8List.fromList(bytes),
        filename,
        contentType,
      );

  /// A stream that [open] can create again for every attempt, with its exact [size] in bytes.
  /// Pass [openRange] (`(start, end) => …`, end exclusive) to enable parallel part uploads.
  factory UploadSource.stream(
    Stream<List<int>> Function() open,
    int size,
    String filename, {
    String? contentType,
    Stream<List<int>> Function(int start, int end)? openRange,
  }) =>
      _StreamUploadSource(open, size, filename, contentType, openRange);

  /// A local file (dart:io platforms only; throws [UnsupportedError] on the web). Parts of
  /// resumable uploads are read with random access, never loading the whole file.
  factory UploadSource.path(
    String path, {
    String? filename,
    String? contentType,
  }) =>
      platform.pathUploadSource(
        path,
        filename: filename,
        contentType: contentType,
      );

  /// Filename sent to the server.
  String get filename;

  /// Exact size in bytes.
  int get size;

  /// Content type of the file part (defaults to a guess from [filename]).
  String get contentType;

  /// Opens a fresh stream of the whole content.
  Stream<List<int>> openRead();

  /// Whether [readRange] is efficient (random access).
  bool get supportsRangeReads => false;

  /// Reads bytes `[start, end)`. The default implementation skips through [openRead].
  Future<Uint8List> readRange(int start, int end) async {
    final out = BytesBuilder(copy: true);
    var position = 0;
    await for (final chunk in openRead()) {
      final chunkStart = position;
      final chunkEnd = position + chunk.length;
      position = chunkEnd;
      if (chunkEnd <= start) continue;
      final from = start > chunkStart ? start - chunkStart : 0;
      final to = end < chunkEnd ? end - chunkStart : chunk.length;
      if (from < to) out.add(chunk.sublist(from, to));
      if (chunkEnd >= end) break;
    }
    final bytes = out.takeBytes();
    if (bytes.length != end - start) {
      throw CloudMediaException(
        'Upload source "$filename" ended early: expected bytes $start-$end, got ${bytes.length}',
      );
    }
    return bytes;
  }

  /// A copy of this source with another filename and/or content type.
  UploadSource withName({String? filename, String? contentType}) =>
      filename == null && contentType == null
          ? this
          : _RenamedUploadSource(this, filename, contentType);
}

class _BytesUploadSource extends UploadSource {
  _BytesUploadSource(this._bytes, this.filename, this._contentType);

  final Uint8List _bytes;
  @override
  final String filename;
  final String? _contentType;

  @override
  int get size => _bytes.length;

  @override
  String get contentType => _contentType ?? guessMimeType(filename);

  @override
  Stream<List<int>> openRead() => Stream<List<int>>.value(_bytes);

  @override
  bool get supportsRangeReads => true;

  @override
  Future<Uint8List> readRange(int start, int end) async =>
      Uint8List.sublistView(_bytes, start, end);
}

class _StreamUploadSource extends UploadSource {
  _StreamUploadSource(
    this._open,
    this.size,
    this.filename,
    this._contentType,
    this._openRange,
  ) {
    if (size < 0) throw ArgumentError.value(size, 'size', 'must be >= 0');
  }

  final Stream<List<int>> Function() _open;
  final Stream<List<int>> Function(int start, int end)? _openRange;
  @override
  final int size;
  @override
  final String filename;
  final String? _contentType;

  @override
  String get contentType => _contentType ?? guessMimeType(filename);

  @override
  Stream<List<int>> openRead() => _open();

  @override
  bool get supportsRangeReads => _openRange != null;

  @override
  Future<Uint8List> readRange(int start, int end) async {
    final openRange = _openRange;
    if (openRange == null) return super.readRange(start, end);
    final out = BytesBuilder(copy: true);
    await for (final chunk in openRange(start, end)) {
      out.add(chunk);
    }
    final bytes = out.takeBytes();
    if (bytes.length != end - start) {
      throw CloudMediaException(
        'Upload source "$filename" returned ${bytes.length} bytes for range $start-$end (expected ${end - start})',
      );
    }
    return bytes;
  }
}

class _RenamedUploadSource extends UploadSource {
  _RenamedUploadSource(this._inner, this._filename, this._contentType);

  final UploadSource _inner;
  final String? _filename;
  final String? _contentType;

  @override
  String get filename => _filename ?? _inner.filename;

  @override
  String get contentType {
    final name = _filename;
    return _contentType ??
        (name != null ? guessMimeType(name) : _inner.contentType);
  }

  @override
  int get size => _inner.size;

  @override
  Stream<List<int>> openRead() => _inner.openRead();

  @override
  bool get supportsRangeReads => _inner.supportsRangeReads;

  @override
  Future<Uint8List> readRange(int start, int end) =>
      _inner.readRange(start, end);
}
