/// Browser implementation (Flutter web, dart2js, dart2wasm). No `dart:io`.
library;

import '../upload_source.dart';

/// True when running in a browser (Flutter web / dart2js / dart2wasm).
const bool isBrowser = true;

/// Process environment (empty in browsers).
Map<String, String> platformEnvironment() => const <String, String>{};

/// `UploadSource.path` implementation.
UploadSource pathUploadSource(
  String path, {
  String? filename,
  String? contentType,
}) =>
    throw UnsupportedError(
      'UploadSource.path is not available in browsers; use UploadSource.bytes or UploadSource.stream.',
    );

/// Whether [error] is a platform network error.
bool isPlatformNetworkError(Object error) => false;

/// Writes [stream] to the file at [path].
Future<void> writeStreamToFile(Stream<List<int>> stream, String path) =>
    throw UnsupportedError(
      'Writing files is not available in browsers; use downloadStream() or download().',
    );
