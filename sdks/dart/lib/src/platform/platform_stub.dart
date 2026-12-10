/// Fallback for platforms without `dart:io` that are not browsers.
library;

import '../upload_source.dart';

/// True when running in a browser (Flutter web / dart2js / dart2wasm).
const bool isBrowser = false;

/// Process environment (empty where there is none).
Map<String, String> platformEnvironment() => const <String, String>{};

/// `UploadSource.path` implementation.
UploadSource pathUploadSource(
  String path, {
  String? filename,
  String? contentType,
}) =>
    throw UnsupportedError(
      'UploadSource.path needs dart:io; use UploadSource.bytes or UploadSource.stream here.',
    );

/// Whether [error] is a platform network error (socket, TLS, HTTP protocol).
bool isPlatformNetworkError(Object error) => false;

/// Writes [stream] to the file at [path].
Future<void> writeStreamToFile(Stream<List<int>> stream, String path) =>
    throw UnsupportedError(
      'Writing files needs dart:io; use downloadStream() or download() here.',
    );
