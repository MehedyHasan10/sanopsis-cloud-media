/// Streaming `multipart/form-data` bodies (fields first, files last). The body can be re-opened
/// for retries and is never fully buffered for path / stream sources.
library;

import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'upload_source.dart';

/// A file part.
class MultipartFilePart {
  const MultipartFilePart(this.field, this.source);
  final String field;
  final UploadSource source;
}

final Random _random = Random();
const String _boundaryChars =
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

String _newBoundary() =>
    'cloudmedia-${List.generate(24, (_) => _boundaryChars[_random.nextInt(_boundaryChars.length)]).join()}';

/// Escapes a header parameter value the way browsers do (`"` → `%22`, newlines → `%0D%0A`).
String _escape(String value) =>
    value.replaceAll(RegExp(r'\r\n|\r|\n'), '%0D%0A').replaceAll('"', '%22');

/// A multipart body description.
class MultipartBody {
  MultipartBody({
    required List<MapEntry<String, String>> fields,
    required List<MultipartFilePart> files,
    String? boundary,
  })  : boundary = boundary ?? _newBoundary(),
        _fields = fields,
        _files = files;

  final String boundary;
  final List<MapEntry<String, String>> _fields;
  final List<MultipartFilePart> _files;

  /// `Content-Type` header value.
  String get contentType => 'multipart/form-data; boundary=$boundary';

  List<int> _fieldBytes() {
    final b = StringBuffer();
    for (final f in _fields) {
      b
        ..write('--$boundary\r\n')
        ..write(
          'Content-Disposition: form-data; name="${_escape(f.key)}"\r\n\r\n',
        )
        ..write(f.value)
        ..write('\r\n');
    }
    return utf8.encode(b.toString());
  }

  List<int> _fileHeader(MultipartFilePart part) => utf8.encode(
        '--$boundary\r\n'
        'Content-Disposition: form-data; name="${_escape(part.field)}"; filename="${_escape(part.source.filename)}"\r\n'
        'Content-Type: ${part.source.contentType}\r\n\r\n',
      );

  static final Uint8List _crlf = Uint8List.fromList(const [13, 10]);

  List<int> get _closing => utf8.encode('--$boundary--\r\n');

  /// Exact body length in bytes.
  int get length {
    var total = _fieldBytes().length + _closing.length;
    for (final part in _files) {
      total += _fileHeader(part).length + part.source.size + _crlf.length;
    }
    return total;
  }

  /// Opens a fresh body stream. [onFileBytes] receives the cumulative number of file bytes
  /// pulled so far (used for upload progress).
  Stream<List<int>> open({void Function(int sent)? onFileBytes}) async* {
    yield _fieldBytes();
    var sent = 0;
    for (final part in _files) {
      yield _fileHeader(part);
      await for (final chunk in part.source.openRead()) {
        yield chunk;
        sent += chunk.length;
        onFileBytes?.call(sent);
      }
      yield _crlf;
    }
    yield _closing;
  }
}
