/// dart:io implementation (servers, CLIs, Flutter mobile and desktop).
library;

import 'dart:io';
import 'dart:typed_data';

import '../errors.dart';
import '../mime.dart';
import '../upload_source.dart';

/// True when running in a browser.
const bool isBrowser = false;

/// Process environment.
Map<String, String> platformEnvironment() => Platform.environment;

/// `UploadSource.path` implementation: stats the file once, streams it for single-request
/// uploads and reads parts with [RandomAccessFile] for resumable uploads.
UploadSource pathUploadSource(
  String path, {
  String? filename,
  String? contentType,
}) {
  final file = File(path);
  final int size;
  try {
    final type = FileSystemEntity.typeSync(path);
    if (type == FileSystemEntityType.notFound) {
      throw CloudMediaException('Cannot read file "$path": no such file');
    }
    if (type != FileSystemEntityType.file) {
      throw CloudMediaException('"$path" is not a file');
    }
    size = file.lengthSync();
  } on FileSystemException catch (e) {
    throw CloudMediaException(
      'Cannot read file "$path": ${e.message}',
      cause: e,
    );
  }
  return _FileUploadSource(
    file,
    size,
    filename ?? basenameOf(path),
    contentType,
  );
}

class _FileUploadSource extends UploadSource {
  _FileUploadSource(this._file, this.size, this.filename, this._contentType);

  final File _file;
  @override
  final int size;
  @override
  final String filename;
  final String? _contentType;

  @override
  String get contentType => _contentType ?? guessMimeType(filename);

  @override
  Stream<List<int>> openRead() => _file.openRead();

  @override
  bool get supportsRangeReads => true;

  @override
  Future<Uint8List> readRange(int start, int end) async {
    final raf = await _file.open();
    try {
      await raf.setPosition(start);
      final out = Uint8List(end - start);
      var offset = 0;
      while (offset < out.length) {
        final read = await raf.readInto(out, offset, out.length);
        if (read <= 0) {
          throw CloudMediaException(
            'Unexpected end of "${_file.path}" at byte ${start + offset} (file changed?)',
          );
        }
        offset += read;
      }
      return out;
    } finally {
      await raf.close();
    }
  }
}

/// Whether [error] is a platform network error (socket, TLS, HTTP protocol).
bool isPlatformNetworkError(Object error) =>
    error is SocketException || error is HttpException || error is TlsException;

/// Writes [stream] to the file at [path] (created or truncated).
Future<void> writeStreamToFile(Stream<List<int>> stream, String path) async {
  final sink = File(path).openWrite();
  try {
    await sink.addStream(stream);
    await sink.flush();
  } finally {
    await sink.close();
  }
}
