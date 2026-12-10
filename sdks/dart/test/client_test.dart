// HTTP behaviour of the client, against package:http's MockClient (no network, no sleeping).
import 'dart:async' show Completer;
import 'dart:convert';
import 'dart:io' show Directory, File;
import 'dart:math' show min;
import 'dart:typed_data';

import 'package:cloudmedia/cloudmedia.dart';
import 'package:cloudmedia/src/multipart.dart';
import 'package:crypto/crypto.dart' as crypto;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

const apiUrl = 'https://api.example.com';

http.Response jsonResponse(
  Object? body, [
  int status = 200,
  Map<String, String> headers = const {},
]) =>
    http.Response(
      jsonEncode(body),
      status,
      headers: {'content-type': 'application/json; charset=utf-8', ...headers},
    );

class Part {
  Part(this.name, this.filename, this.contentType, this.bytes);
  final String name;
  final String? filename;
  final String? contentType;
  final List<int> bytes;
  String get text => utf8.decode(bytes);
}

/// Minimal multipart/form-data parser for assertions.
List<Part> parseMultipart(http.Request request) {
  final contentType = request.headers['content-type']!;
  final boundary =
      RegExp(r'boundary=([^;]+)').firstMatch(contentType)!.group(1)!;
  final body = latin1.decode(request.bodyBytes);
  final chunks = body.split('--$boundary');
  expect(chunks.first, '', reason: 'no preamble');
  expect(chunks.last, '--\r\n', reason: 'closing boundary');
  final parts = <Part>[];
  for (final chunk in chunks.sublist(1, chunks.length - 1)) {
    expect(chunk.startsWith('\r\n') && chunk.endsWith('\r\n'), isTrue);
    final inner = chunk.substring(2, chunk.length - 2);
    final sep = inner.indexOf('\r\n\r\n');
    final head = inner.substring(0, sep);
    final content = inner.substring(sep + 4);
    parts.add(
      Part(
        RegExp(r'name="([^"]*)"').firstMatch(head)!.group(1)!,
        RegExp(r'filename="([^"]*)"').firstMatch(head)?.group(1),
        RegExp(r'Content-Type: ([^\r\n]+)').firstMatch(head)?.group(1),
        latin1.encode(content),
      ),
    );
  }
  return parts;
}

CloudMedia client(
  http.Client mock, {
  List<Duration>? sleeps,
  int maxRetries = 2,
  int chunkThreshold = defaultChunkThreshold,
  int? partSize,
  String? uploadToken,
  bool credentials = true,
  Duration timeout = const Duration(seconds: 60),
  Clock? clock,
  Sleeper? sleep,
}) =>
    CloudMedia(
      apiUrl: apiUrl,
      apiKey: credentials ? 'key' : null,
      apiSecret: credentials ? 'secret' : null,
      uploadToken: uploadToken,
      maxRetries: maxRetries,
      chunkThreshold: chunkThreshold,
      partSize: partSize,
      timeout: timeout,
      httpClient: mock,
      sleep: sleep ?? (d) async => sleeps?.add(d),
      clock: clock,
    );

Map<String, Object?> sessionJson({
  List<int> uploadedParts = const [],
  int size = 10,
  String status = 'ACTIVE',
}) =>
    {
      'id': 'sess_1',
      'assetId': 'a1',
      'filename': 'clip.bin',
      'size': size,
      'partSize': 4,
      'totalParts': 3,
      'uploadedParts': uploadedParts,
      'status': status,
      'expiresAt': '2026-01-02T00:00:00.000Z',
    };

/// Mock server for the resumable flow. Records session bodies, PUT requests and completions.
class ResumableServer {
  ResumableServer({
    this.uploadedParts = const [],
    this.size = 10,
    this.status = 'ACTIVE',
  });

  final List<int> uploadedParts;
  final int size;
  final String status;
  final List<Map<String, dynamic>> sessionBodies = [];
  final Map<int, http.Request> puts = {};
  final List<String> calls = [];
  late final MockClient mock = MockClient((req) async {
    final path = req.url.path;
    calls.add('${req.method} $path');
    if (req.method == 'POST' && path == '/api/v1/upload/sessions') {
      sessionBodies.add(jsonDecode(req.body) as Map<String, dynamic>);
      return jsonResponse(sessionJson(size: size), 201);
    }
    if (req.method == 'GET' && path == '/api/v1/upload/sessions/sess_1') {
      return jsonResponse(
        sessionJson(uploadedParts: uploadedParts, size: size, status: status),
      );
    }
    final m = RegExp(r'^/api/v1/upload/sessions/sess_1/parts/(\d+)$')
        .firstMatch(path);
    if (req.method == 'PUT' && m != null) {
      final n = int.parse(m.group(1)!);
      puts[n] = req;
      return jsonResponse({
        'partNumber': n,
        'etag': 'etag-$n',
        'size': req.bodyBytes.length,
      });
    }
    if (req.method == 'POST' &&
        path == '/api/v1/upload/sessions/sess_1/complete') {
      return jsonResponse({
        'id': 'a1',
        'publicId': 'clip',
        'size': size,
        'status': 'READY',
      });
    }
    return http.Response('unexpected ${req.method} $path', 500);
  });
}

final Uint8List tenBytes = Uint8List.fromList(List<int>.generate(10, (i) => i));

void expectParts(
  ResumableServer server,
  Iterable<int> partNumbers,
  List<int> data,
) {
  expect(server.puts.keys.toList()..sort(), partNumbers.toList());
  for (final n in partNumbers) {
    final expected = data.sublist((n - 1) * 4, min(data.length, n * 4));
    final req = server.puts[n]!;
    expect(req.bodyBytes, expected, reason: 'part $n bytes');
    expect(req.headers['content-type'], 'application/octet-stream');
    expect(
      req.headers['x-part-sha256'],
      crypto.sha256.convert(expected).toString(),
    );
  }
}

void main() {
  group('transport', () {
    test(
      'Basic auth, Accept, User-Agent; /api/v1 appended exactly once',
      () async {
        final requests = <http.Request>[];
        final mock = MockClient((req) async {
          requests.add(req);
          return jsonResponse({'id': 'a1'});
        });
        for (final url in [
          apiUrl,
          '$apiUrl/',
          '$apiUrl/api/v1',
          '$apiUrl/api/v1/',
        ]) {
          await CloudMedia(
            apiUrl: url,
            apiKey: 'key',
            apiSecret: 'secret',
            httpClient: mock,
          ).assets.get('a1');
        }
        expect(requests.map((r) => r.url.toString()).toSet(), {
          'https://api.example.com/api/v1/assets/a1',
        });
        final r = requests.first;
        expect(r.method, 'GET');
        expect(
          r.headers['authorization'],
          'Basic ${base64.encode(utf8.encode('key:secret'))}',
        );
        expect(r.headers['authorization'], 'Basic a2V5OnNlY3JldA==');
        expect(r.headers['user-agent'], 'cloudmedia-dart/1.0.0');
        expect(r.headers['accept'], 'application/json');

        await CloudMedia(
          apiUrl: 'https://x.example.com/cm',
          apiKey: 'k',
          apiSecret: 's',
          httpClient: mock,
        ).assets.get('a/b');
        expect(
          requests.last.url.toString(),
          'https://x.example.com/cm/api/v1/assets/a%2Fb',
        );
        expect(
          apiBaseFor('https://x.example.com/cm//'),
          'https://x.example.com/cm/api/v1',
        );
      },
    );

    test(
      'query encoding: nulls skipped, lists comma-joined, booleans, dates',
      () async {
        late http.Request captured;
        final mock = MockClient((req) async {
          captured = req;
          return jsonResponse({
            'items': [],
            'total': 0,
            'page': 2,
            'pageSize': 20,
            'totalPages': 0,
          });
        });
        await client(mock).assets.list(
              AssetListParams(
                folder: 'x/y',
                recursive: true,
                tags: const ['a', 'b c'],
                from: DateTime.utc(2026, 1, 1),
                page: 2,
              ),
            );
        expect(captured.url.queryParameters, {
          'folder': 'x/y',
          'recursive': 'true',
          'tags': 'a,b c',
          'from': '2026-01-01T00:00:00.000Z',
          'page': '2',
        });
        expect(captured.url.query, contains('tags=a%2Cb%20c'));
        expect(
          encodeQuery({'a': null, 'b': '', 'c': false, 'd': 2.0}),
          '?c=false&d=2',
        );
      },
    );

    test('request() escape hatch', () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse([
          {'tag': 'x', 'count': 1},
        ]);
      });
      final result =
          await client(mock).request('get', 'tags', query: {'projectId': 'p1'});
      expect(captured.method, 'GET');
      expect(
        captured.url.toString(),
        'https://api.example.com/api/v1/tags?projectId=p1',
      );
      expect(result, [
        {'tag': 'x', 'count': 1},
      ]);

      await client(mock).request(
        'POST',
        '/webhooks',
        body: {
          'url': 'https://hook',
          'events': ['asset.uploaded'],
        },
      );
      expect(captured.headers['content-type'], 'application/json');
      expect(jsonDecode(captured.body), {
        'url': 'https://hook',
        'events': ['asset.uploaded'],
      });
    });

    test('apiUrl is required for API calls', () async {
      final cm = CloudMedia(
        httpClient: MockClient((_) async => jsonResponse({})),
      );
      expect(() => cm.assets.get('a1'), throwsA(isA<ConfigurationException>()));
    });

    test('fromEnv reads CLOUDMEDIA_* variables', () {
      final cm = CloudMedia.fromEnv(
        environment: {
          'CLOUDMEDIA_API_URL': 'https://api.example.com',
          'CLOUDMEDIA_MEDIA_URL': 'https://media.example.com',
          'CLOUDMEDIA_CLOUD_NAME': 'demo',
          'CLOUDMEDIA_API_KEY': 'k',
          'CLOUDMEDIA_API_SECRET': 's',
        },
      );
      expect(cm.config.apiUrl, 'https://api.example.com');
      expect(cm.config.cloudName, 'demo');
      expect(cm.config.apiSecret, 's');
      expect(cm.config.toString(), contains('apiSecret: ***'));
      expect(
        cm.url('x', {'width': 10}),
        'https://media.example.com/demo/w_10/x',
      );
      expect(
        CloudMedia.fromEnv(environment: {'CLOUDMEDIA_CLOUD_NAME': ''})
            .config
            .cloudName,
        isNull,
      );
    });
  });

  group('retries', () {
    test('429 with Retry-After: 0 is retried once', () async {
      var calls = 0;
      final sleeps = <Duration>[];
      final mock = MockClient((req) async {
        calls++;
        if (calls == 1) {
          return jsonResponse(
            {
              'statusCode': 429,
              'error': 'Too Many Requests',
              'message': 'slow down',
            },
            429,
            {'Retry-After': '0'},
          );
        }
        return jsonResponse({'id': 'a1'});
      });
      final asset = await client(mock, sleeps: sleeps).assets.get('a1');
      expect(asset.id, 'a1');
      expect(calls, 2);
      expect(sleeps, [Duration.zero]);
    });

    test('no retry when Retry-After exceeds maxRetryDelay', () async {
      var calls = 0;
      final sleeps = <Duration>[];
      final mock = MockClient((req) async {
        calls++;
        return jsonResponse(
          {
            'statusCode': 429,
            'error': 'Too Many Requests',
            'message': 'slow down',
            'requestId': 'r1',
          },
          429,
          {'retry-after': '120'},
        );
      });
      await expectLater(
        client(mock, sleeps: sleeps).assets.get('a1'),
        throwsA(
          isA<RateLimitException>()
              .having((e) => e.retryAfter, 'retryAfter', 120)
              .having((e) => e.statusCode, 'statusCode', 429)
              .having((e) => e.requestId, 'requestId', 'r1'),
        ),
      );
      expect(calls, 1);
      expect(sleeps, isEmpty);
    });

    test('details.retryAfterSeconds is honoured', () async {
      var calls = 0;
      final sleeps = <Duration>[];
      final mock = MockClient((req) async {
        calls++;
        return calls == 1
            ? jsonResponse({
                'statusCode': 429,
                'error': 'Too Many Requests',
                'message': 'slow down',
                'details': {'retryAfterSeconds': 2},
              }, 429)
            : jsonResponse({'id': 'a1'});
      });
      await client(mock, sleeps: sleeps).assets.get('a1');
      expect(sleeps, [const Duration(seconds: 2)]);
    });

    test(
        '5xx is retried maxRetries times with jittered back-off, then ServerException',
        () async {
      var calls = 0;
      final sleeps = <Duration>[];
      final mock = MockClient((req) async {
        calls++;
        return jsonResponse({
          'statusCode': 503,
          'error': 'Service Unavailable',
          'message': 'busy',
        }, 503);
      });
      await expectLater(
        client(mock, sleeps: sleeps).assets.get('a1'),
        throwsA(isA<ServerException>()),
      );
      expect(calls, 3);
      expect(sleeps, hasLength(2));
      expect(sleeps[0].inMilliseconds, inInclusiveRange(375, 625));
      expect(sleeps[1].inMilliseconds, inInclusiveRange(750, 1250));
    });

    test('network errors are retried, then ConnectionException', () async {
      var calls = 0;
      final ok = MockClient((req) async {
        calls++;
        if (calls == 1) throw http.ClientException('connection reset', req.url);
        return jsonResponse({'id': 'a1'});
      });
      expect((await client(ok, sleeps: []).assets.get('a1')).id, 'a1');
      expect(calls, 2);

      calls = 0;
      final down = MockClient((req) async {
        calls++;
        throw http.ClientException('connection refused', req.url);
      });
      await expectLater(
        client(down, sleeps: []).assets.get('a1'),
        throwsA(
          isA<ConnectionException>().having(
            (e) => e.statusCode,
            'statusCode',
            0,
          ),
        ),
      );
      expect(calls, 3);
    });

    test('timeouts become TimeoutException', () async {
      final mock = MockClient((req) => Completer<http.Response>().future);
      await expectLater(
        client(
          mock,
          maxRetries: 0,
          timeout: const Duration(milliseconds: 20),
        ).assets.get('a1'),
        throwsA(
          isA<TimeoutException>().having(
            (e) => e,
            'is a ConnectionException',
            isA<ConnectionException>(),
          ),
        ),
      );
    });
  });

  group('errors', () {
    test(
      '404 envelope → NotFoundException with requestId and details',
      () async {
        final mock = MockClient(
          (req) async => jsonResponse(
            {
              'statusCode': 404,
              'error': 'Not Found',
              'message': 'Asset not found',
              'requestId': 'req_123',
              'details': {'id': 'a1'},
            },
            404,
            {'x-request-id': 'req_header'},
          ),
        );
        await expectLater(
          client(mock).assets.get('a1'),
          throwsA(
            isA<NotFoundException>()
                .having((e) => e.statusCode, 'statusCode', 404)
                .having((e) => e.message, 'message', 'Asset not found')
                .having((e) => e.requestId, 'requestId', 'req_123')
                .having((e) => e.error, 'error', 'Not Found')
                .having((e) => e.details, 'details', {'id': 'a1'}),
          ),
        );
      },
    );

    test(
      'requestId falls back to X-Request-Id; text bodies become the message',
      () async {
        final mock = MockClient(
          (req) async => http.Response(
            'upstream exploded',
            502,
            headers: {'X-Request-Id': 'req_hdr'},
          ),
        );
        await expectLater(
          client(mock, maxRetries: 0).assets.get('a1'),
          throwsA(
            isA<ServerException>()
                .having((e) => e.requestId, 'requestId', 'req_hdr')
                .having((e) => e.message, 'message', 'upstream exploded')
                .having((e) => e.statusCode, 'statusCode', 502),
          ),
        );
      },
    );

    test('status → exception type', () async {
      final expected = <int, TypeMatcher<CloudMediaApiException>>{
        400: isA<ValidationException>(),
        422: isA<ValidationException>(),
        401: isA<AuthenticationException>(),
        403: isA<PermissionDeniedException>(),
        409: isA<ConflictException>(),
        413: isA<PayloadTooLargeException>(),
        500: isA<ServerException>(),
      };
      for (final entry in expected.entries) {
        final mock = MockClient(
          (req) async => jsonResponse({'message': 'nope'}, entry.key),
        );
        await expectLater(
          client(mock, maxRetries: 0).assets.get('a1'),
          throwsA(entry.value),
          reason: '${entry.key}',
        );
      }
      final teapot = MockClient((req) async => http.Response('', 418));
      await expectLater(
        client(teapot).assets.get('a1'),
        throwsA(
          isA<CloudMediaApiException>()
              .having((e) => e.runtimeType, 'type', CloudMediaApiException)
              .having((e) => e.message, 'message', 'HTTP 418'),
        ),
      );
    });
  });

  group('upload (single request)', () {
    test(
        'multipart: fields first in canonical order, tags comma list, eager `;`, file last',
        () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({
          'id': 'a1',
          'publicId': 'products/shoe-1',
          'status': 'READY',
        }, 201);
      });
      final progress = <UploadProgress>[];
      final asset = await client(mock).upload(
        UploadSource.bytes(utf8.encode('hello'), 'photo.jpg'),
        UploadOptions(
          wait: false,
          eager: const [
            {'width': 300, 'crop': 'fill'},
            'w_600',
          ],
          overwrite: true,
          tags: const ['a', 'b'],
          publicId: 'shoe-1',
          folder: 'products',
          onProgress: progress.add,
        ),
      );
      expect(captured.method, 'POST');
      expect(captured.url.toString(), 'https://api.example.com/api/v1/upload');
      expect(
        captured.headers['content-type'],
        startsWith('multipart/form-data; boundary='),
      );
      expect(captured.headers['authorization'], startsWith('Basic '));
      final parts = parseMultipart(captured);
      expect(parts.map((p) => p.name).toList(), [
        'folder',
        'publicId',
        'tags',
        'overwrite',
        'eager',
        'wait',
        'file',
      ]);
      expect(parts.map((p) => p.filename).take(6), everyElement(isNull));
      expect(parts[0].text, 'products');
      expect(parts[1].text, 'shoe-1');
      expect(parts[2].text, 'a,b');
      expect(parts[3].text, 'true');
      expect(parts[4].text, 'w_300,c_fill;w_600');
      expect(parts[5].text, 'false');
      expect(parts.last.filename, 'photo.jpg');
      expect(parts.last.contentType, 'image/jpeg');
      expect(parts.last.text, 'hello');
      expect(asset.id, 'a1');
      expect(asset.publicId, 'products/shoe-1');
      expect(progress.first.loaded, 0);
      expect(progress.last.loaded, 5);
      expect(progress.last.ratio, 1);
    });

    test(
        'every field in order; filename / contentType overrides; non-ASCII values',
        () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({'id': 'a1'});
      });
      await client(mock).upload(
        UploadSource.bytes([1, 2, 3], 'x.bin'),
        const UploadOptions(
          projectId: 'p1',
          folder: 'f',
          publicId: 'id',
          access: AssetAccess.private,
          tags: ['t'],
          title: 'Café ☕',
          description: 'd',
          altText: 'alt',
          uploadPreset: 'preset',
          overwrite: false,
          useFilename: true,
          uniqueFilename: false,
          eager: [],
          wait: true,
          filename: 'renamed.png',
          contentType: 'image/x-custom',
        ),
      );
      final parts = parseMultipart(captured);
      expect(parts.map((p) => p.name).toList(), [
        'projectId',
        'folder',
        'publicId',
        'access',
        'tags',
        'title',
        'description',
        'altText', //
        'uploadPreset',
        'overwrite',
        'useFilename',
        'uniqueFilename',
        'wait',
        'file',
      ]);
      expect(parts[5].text, 'Café ☕');
      expect(parts.last.filename, 'renamed.png');
      expect(parts.last.contentType, 'image/x-custom');
      expect(parts.last.bytes, [1, 2, 3]);
    });

    test('multipart length matches the streamed body', () async {
      final body = MultipartBody(
        fields: const [MapEntry('title', 'Café ☕'), MapEntry('tags', 'a,b')],
        files: [
          MultipartFilePart(
            'files',
            UploadSource.bytes(List<int>.filled(1000, 7), 'a "quoted".jpg'),
          ),
          MultipartFilePart(
            'files',
            UploadSource.stream(() => Stream.value(const [1, 2]), 2, 'b.txt'),
          ),
        ],
      );
      final bytes = await body.open().expand((chunk) => chunk).toList();
      expect(bytes.length, body.length);
      expect(latin1.decode(bytes), contains('filename="a %22quoted%22.jpg"'));
    });

    test('upload token mode: X-Upload-Token and no Authorization', () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({'id': 'a1'});
      });
      await client(
        mock,
        credentials: false,
        uploadToken: 'tok_cfg',
      ).upload(UploadSource.bytes([1], 'a.png'));
      expect(captured.headers['x-upload-token'], 'tok_cfg');
      expect(captured.headers.containsKey('authorization'), isFalse);

      await client(mock).upload(
        UploadSource.bytes([1], 'a.png'),
        const UploadOptions(uploadToken: 'tok_opt'),
      );
      expect(captured.headers['x-upload-token'], 'tok_opt');
      expect(captured.headers.containsKey('authorization'), isFalse);
    });

    test(
      'uploadWithToken posts to token.uploadUrl with token.header',
      () async {
        late http.Request captured;
        final mock = MockClient((req) async {
          captured = req;
          return jsonResponse({'id': 'a1'});
        });
        final cm = CloudMedia(
          httpClient: mock,
        ); // no apiUrl, no credentials: like a Flutter app
        final token = UploadTokenResponse.fromJson({
          'token': 'tok_1',
          'expiresAt': '2026-01-01T00:00:00.000Z',
          'uploadUrl': 'https://up.example.com/api/v1/upload',
          'header': 'X-Upload-Token',
        });
        await cm.uploadWithToken(
          UploadSource.bytes([1, 2], 'a.png'),
          token,
          const UploadOptions(folder: 'u'),
        );
        expect(captured.url.toString(), 'https://up.example.com/api/v1/upload');
        expect(captured.headers['x-upload-token'], 'tok_1');
        expect(captured.headers.containsKey('authorization'), isFalse);
        expect(parseMultipart(captured).map((p) => p.name).toList(), [
          'folder',
          'file',
        ]);
      },
    );

    test(
      'signedParams are sent instead of the fields, without Authorization',
      () async {
        late http.Request captured;
        final mock = MockClient((req) async {
          captured = req;
          return jsonResponse({'id': 'a1'});
        });
        final signed = CloudMedia(
          apiKey: 'k',
          apiSecret: 's',
        ).signUploadParams({'folder': 'x'}, 1767225600);
        await client(mock, credentials: false).upload(
          UploadSource.bytes([1], 'a.png'),
          UploadOptions(signedParams: signed, folder: 'ignored'),
        );
        final parts = parseMultipart(captured);
        expect(parts.map((p) => p.name).toList(), [
          'folder',
          'timestamp',
          'api_key',
          'signature',
          'file',
        ]);
        expect(parts[0].text, 'x');
        expect(captured.headers.containsKey('authorization'), isFalse);
      },
    );

    test('UploadSource.path streams a local file', () async {
      final dir = Directory.systemTemp.createTempSync('cloudmedia_test');
      addTearDown(() => dir.deleteSync(recursive: true));
      final file = File('${dir.path}/doc.pdf')
        ..writeAsBytesSync(utf8.encode('%PDF-1.4 test'));
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({'id': 'a1'});
      });
      await client(mock).upload(UploadSource.path(file.path));
      final filePart = parseMultipart(captured).single;
      expect(filePart.filename, 'doc.pdf');
      expect(filePart.contentType, 'application/pdf');
      expect(filePart.text, '%PDF-1.4 test');
      expect(
        () => UploadSource.path('${dir.path}/missing.bin'),
        throwsA(isA<CloudMediaException>()),
      );
    });

    test('uploadMany never throws per file', () async {
      final mock = MockClient((req) async {
        final name = parseMultipart(req).last.filename;
        return name == 'big.jpg'
            ? jsonResponse({
                'statusCode': 413,
                'error': 'Payload Too Large',
                'message': 'too big',
              }, 413)
            : jsonResponse({'id': 'id-$name'});
      });
      final results = await client(mock).uploadMany([
        UploadSource.bytes([1], 'a.jpg'),
        UploadSource.bytes([2], 'big.jpg'),
        UploadSource.bytes([3], 'c.jpg'),
      ], concurrency: 2);
      expect(results.map((r) => r.filename).toList(), [
        'a.jpg',
        'big.jpg',
        'c.jpg',
      ]);
      expect(results[0].asset!.id, 'id-a.jpg');
      expect(results[1].ok, isFalse);
      expect(results[1].error, isA<PayloadTooLargeException>());
      expect(results[2].ok, isTrue);
    });

    test('uploadBulk sends repeated files parts after the fields', () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({
          'results': [
            {
              'filename': 'a.jpg',
              'asset': {'id': 'a1'},
            },
            {
              'filename': 'b.jpg',
              'error': {'statusCode': 415, 'message': 'unsupported'},
            },
            {'filename': 'c.jpg', 'error': 'quarantined'},
          ],
        });
      });
      final results = await client(mock).uploadBulk([
        UploadSource.bytes([1], 'a.jpg'),
        UploadSource.bytes([2], 'b.jpg'),
        UploadSource.bytes([3], 'c.jpg'),
      ], const UploadOptions(folder: 'bulk'));
      expect(captured.url.path, '/api/v1/upload/bulk');
      expect(parseMultipart(captured).map((p) => p.name).toList(), [
        'folder',
        'files',
        'files',
        'files',
      ]);
      expect(results[0].asset!.id, 'a1');
      expect(results[1].error!.statusCode, 415);
      expect(results[2].error!.message, 'quarantined');
    });
  });

  group('resumable uploads', () {
    test(
        'size > chunkThreshold: session (tags/eager arrays), exact parts with X-Part-Sha256, complete',
        () async {
      final server = ResumableServer();
      UploadSessionDto? seen;
      final progress = <UploadProgress>[];
      final asset =
          await client(server.mock, chunkThreshold: 4, maxRetries: 0).upload(
        UploadSource.bytes(tenBytes, 'clip.bin'),
        UploadOptions(
          folder: 'videos',
          tags: const ['a', 'b'],
          eager: const [
            {'width': 100},
          ],
          onSession: (s) => seen = s,
          onProgress: progress.add,
        ),
      );
      expect(server.sessionBodies.single, {
        'filename': 'clip.bin',
        'size': 10,
        'folder': 'videos',
        'tags': ['a', 'b'],
        'eager': ['w_100'],
      });
      expect(seen!.id, 'sess_1');
      expect(seen!.partSize, 4);
      expectParts(server, [1, 2, 3], tenBytes);
      expect(server.calls.last, 'POST /api/v1/upload/sessions/sess_1/complete');
      expect(asset.id, 'a1');
      expect(progress.first.loaded, 0);
      expect(progress.last.loaded, 10);
    });

    test(
      'partSize is sent only when configured; resumable can be forced',
      () async {
        final server = ResumableServer();
        await client(server.mock, partSize: 4).upload(
          UploadSource.bytes(tenBytes, 'clip.bin'),
          const UploadOptions(resumable: true),
        );
        expect(server.sessionBodies.single, {
          'filename': 'clip.bin',
          'size': 10,
          'partSize': 4,
        });
      },
    );

    test('resumeUpload skips uploadedParts', () async {
      final server = ResumableServer(uploadedParts: [1, 3]);
      final progress = <UploadProgress>[];
      final asset = await client(server.mock).resumeUpload(
        'sess_1',
        UploadSource.bytes(tenBytes, 'clip.bin'),
        UploadOptions(onProgress: progress.add),
      );
      expect(server.calls.first, 'GET /api/v1/upload/sessions/sess_1');
      expect(server.sessionBodies, isEmpty);
      expectParts(server, [2], tenBytes);
      expect(progress.first.loaded, 6);
      expect(progress.last.loaded, 10);
      expect(asset.id, 'a1');
    });

    test(
      'resume fails when the size differs or the session is not ACTIVE',
      () async {
        await expectLater(
          client(ResumableServer(size: 99).mock)
              .resumeUpload('sess_1', UploadSource.bytes(tenBytes, 'clip.bin')),
          throwsA(isA<CloudMediaException>()),
        );
        await expectLater(
          client(ResumableServer(status: 'COMPLETED').mock)
              .resumeUpload('sess_1', UploadSource.bytes(tenBytes, 'clip.bin')),
          throwsA(isA<CloudMediaException>()),
        );
      },
    );

    test('stream sources are cut sequentially into exact parts', () async {
      final server = ResumableServer(uploadedParts: [2]);
      final source = UploadSource.stream(
        () => Stream<List<int>>.fromIterable([
          [0, 1, 2],
          [3, 4, 5, 6, 7, 8, 9],
        ]),
        10,
        'clip.bin',
      );
      expect(source.supportsRangeReads, isFalse);
      await client(server.mock).resumeUpload('sess_1', source);
      expectParts(server, [1, 3], tenBytes);
    });

    test('file paths are read by range', () async {
      final dir = Directory.systemTemp.createTempSync('cloudmedia_test');
      addTearDown(() => dir.deleteSync(recursive: true));
      final file = File('${dir.path}/clip.bin')..writeAsBytesSync(tenBytes);
      final server = ResumableServer();
      await client(
        server.mock,
        chunkThreshold: 4,
      ).upload(UploadSource.path(file.path));
      expectParts(server, [1, 2, 3], tenBytes);
    });
  });

  group('resources', () {
    test('assets.iterate walks every page lazily', () async {
      var calls = 0;
      final mock = MockClient((req) async {
        calls++;
        final q = req.url.queryParameters;
        expect(q['pageSize'], '100');
        expect(q['folder'], 'products');
        final page = int.parse(q['page']!);
        return jsonResponse({
          'items': page == 1
              ? [
                  {'id': 'a1'},
                  {'id': 'a2'},
                ]
              : [
                  {'id': 'a3'},
                ],
          'total': 3,
          'page': page,
          'pageSize': 100,
          'totalPages': 2,
        });
      });
      final cm = client(mock);
      final ids = await cm.assets
          .iterate(const AssetListParams(folder: 'products'))
          .map((a) => a.id)
          .toList();
      expect(ids, ['a1', 'a2', 'a3']);
      expect(calls, 2);
      expect(
        (await cm.assets.listAll(const AssetListParams(folder: 'products')))
            .length,
        3,
      );
    });

    test(
        'createUploadToken: body has only given keys; header / uploadUrl defaults',
        () async {
      late http.Request captured;
      final mock = MockClient((req) async {
        captured = req;
        return jsonResponse({
          'token': 'tok_1',
          'expiresAt': '2026-01-01T00:10:00.000Z',
        });
      });
      final token = await client(mock).createUploadToken(
        folder: 'user-uploads',
        maxBytes: 1000,
        allowedFormats: ['jpg'],
        expiresIn: 600,
      );
      expect(captured.method, 'POST');
      expect(captured.url.path, '/api/v1/upload/presigned');
      expect(jsonDecode(captured.body), {
        'folder': 'user-uploads',
        'maxBytes': 1000,
        'allowedFormats': ['jpg'],
        'expiresIn': 600,
      });
      expect(token.token, 'tok_1');
      expect(token.header, 'X-Upload-Token');
      expect(token.uploadUrl, 'https://api.example.com/api/v1/upload');
      expect(token.expiresAt, DateTime.utc(2026, 1, 1, 0, 10));
      expect(
        token.toJson()['uploadUrl'],
        'https://api.example.com/api/v1/upload',
      );

      final custom = MockClient(
        (req) async => jsonResponse({
          'token': 't',
          'expiresAt': 'x',
          'uploadUrl': 'https://u/api/v1/upload',
          'header': 'X-Custom',
        }),
      );
      final t2 = await client(custom).createUploadToken();
      expect(t2.header, 'X-Custom');
      expect(t2.uploadUrl, 'https://u/api/v1/upload');
    });

    test('waitForJob polls until a terminal state', () async {
      final statuses = ['QUEUED', 'ACTIVE', 'COMPLETED'];
      var i = 0;
      final mock = MockClient((req) async {
        expect(req.url.path, '/api/v1/jobs/j1');
        return jsonResponse({
          'id': 'j1',
          'type': 'video.transcode',
          'queue': 'video',
          'status': statuses[i++],
          'progress': 50,
        });
      });
      final sleeps = <Duration>[];
      final seen = <String>[];
      final job = await client(
        mock,
        sleeps: sleeps,
      ).waitForJob('j1', onProgress: (j) => seen.add(j.status));
      expect(job.status, JobStatus.completed);
      expect(job.isTerminal, isTrue);
      expect(seen, statuses);
      expect(sleeps, [const Duration(seconds: 1), const Duration(seconds: 1)]);
    });

    test('waitForJob times out with TimeoutException', () async {
      var now = DateTime.utc(2026);
      var calls = 0;
      final mock = MockClient((req) async {
        calls++;
        return jsonResponse({'id': 'j1', 'status': 'ACTIVE'});
      });
      final cm = client(
        mock,
        clock: () => now,
        sleep: (d) async {
          now = now.add(d);
        },
      );
      await expectLater(
        cm.waitForJob(
          'j1',
          interval: const Duration(seconds: 1),
          timeout: const Duration(seconds: 3),
        ),
        throwsA(isA<TimeoutException>()),
      );
      expect(calls, 4);
    });

    test('purge sends ?permanent=true, delete does not', () async {
      final requests = <http.Request>[];
      final mock = MockClient((req) async {
        requests.add(req);
        return http.Response('', 204);
      });
      final cm = client(mock);
      await cm.assets.purge('a1');
      await cm.assets.delete('a1');
      expect(requests[0].method, 'DELETE');
      expect(
        requests[0].url.toString(),
        'https://api.example.com/api/v1/assets/a1?permanent=true',
      );
      expect(
        requests[1].url.toString(),
        'https://api.example.com/api/v1/assets/a1',
      );
    });

    test('update / move / share / transform / bulk bodies', () async {
      final requests = <http.Request>[];
      final mock = MockClient((req) async {
        requests.add(req);
        return jsonResponse({
          'id': 'x',
          'url': 'u',
          'succeeded': ['a1'],
          'failed': [],
        });
      });
      final cm = client(mock);
      await cm.assets.move('a1', null);
      await cm.assets.update('a1', {
        'title': 'T',
        'tags': ['x'],
      });
      await cm.assets.share('a1', expiresIn: 3600, allowDownload: false);
      await cm.assets.transform('a1', {'width': 200, 'crop': 'fill'});
      await cm.assets.signedUrl('a1', expiresIn: 60, transformation: 'w_100');
      final bulk = await cm.assets.bulk(BulkAction.tag, ['a1'], tags: ['x']);
      await cm.folders.create(path: 'a/b/c');

      expect(requests[0].method, 'PATCH');
      expect(jsonDecode(requests[0].body), {'folderId': null});
      expect(jsonDecode(requests[1].body), {
        'title': 'T',
        'tags': ['x'],
      });
      expect(requests[2].url.path, '/api/v1/assets/a1/share');
      expect(jsonDecode(requests[2].body), {
        'expiresIn': 3600,
        'allowDownload': false,
      });
      expect(jsonDecode(requests[3].body), {'transformation': 'w_200,c_fill'});
      expect(jsonDecode(requests[4].body), {
        'expiresIn': 60,
        'transformation': 'w_100',
      });
      expect(jsonDecode(requests[5].body), {
        'action': 'tag',
        'ids': ['a1'],
        'tags': ['x'],
      });
      expect(bulk.succeeded, ['a1']);
      expect(jsonDecode(requests[6].body), {'path': 'a/b/c'});
    });

    test(
      'download returns bytes; replaceFile sends comment then file',
      () async {
        final requests = <http.Request>[];
        final mock = MockClient((req) async {
          requests.add(req);
          if (req.url.path.endsWith('/download')) {
            return http.Response.bytes([9, 8, 7], 200);
          }
          return jsonResponse({'id': 'a1', 'version': 2});
        });
        final cm = client(mock);
        expect(await cm.assets.download('a1'), [9, 8, 7]);
        final asset = await cm.assets.replaceFile(
          'a1',
          UploadSource.bytes([1], 'new.png'),
          comment: 'v2',
        );
        expect(asset.version, 2);
        expect(requests[1].method, 'PUT');
        expect(requests[1].url.path, '/api/v1/assets/a1/file');
        expect(parseMultipart(requests[1]).map((p) => p.name).toList(), [
          'comment',
          'file',
        ]);
      },
    );

    test('getUsage', () async {
      final mock = MockClient((req) async {
        expect(
          req.url.toString(),
          'https://api.example.com/api/v1/usage?projectId=p1',
        );
        return jsonResponse({'storageBytes': 10});
      });
      expect(await client(mock).getUsage(projectId: 'p1'), {
        'storageBytes': 10,
      });
    });
  });
}
