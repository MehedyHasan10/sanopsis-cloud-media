import 'dart:convert';

import 'package:cloudmedia_flutter/cloudmedia_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

http.Response json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

MockClient backend(List<http.Request> requests, {int tokenStatus = 200, Map<String, Object?>? token}) =>
    MockClient((req) async {
      requests.add(req);
      if (req.url.host == 'app.example.com') {
        if (tokenStatus != 200) return json({'error': 'Unauthorized'}, tokenStatus);
        return json(token ??
            {
              'token': 'tok_1',
              'expiresAt': '2026-01-01T00:00:00.000Z',
              'uploadUrl': 'https://api.example.com/api/v1/upload',
              'header': 'X-Upload-Token',
            });
      }
      return json({'id': 'a1', 'publicId': 'uploads/hello', 'status': 'READY'}, 201);
    });

void main() {
  test('fetches a token from the backend, then uploads with X-Upload-Token and no Authorization', () async {
    final requests = <http.Request>[];
    final uploader = CloudMediaUploader(
      tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'),
      tokenHeaders: const {'Authorization': 'Bearer user-session'},
      httpClient: backend(requests),
    );
    final ratios = <double>[];
    final asset = await uploader.upload(
      UploadSource.bytes(utf8.encode('hello'), 'hello.txt'),
      options: const UploadOptions(folder: 'uploads'),
      onProgress: (p) => ratios.add(p.ratio),
    );

    expect(requests, hasLength(2));
    final tokenRequest = requests[0];
    expect(tokenRequest.method, 'POST');
    expect(tokenRequest.url.toString(), 'https://app.example.com/api/upload-token');
    expect(jsonDecode(tokenRequest.body), {'filename': 'hello.txt', 'size': 5, 'type': 'text/plain'});
    expect(tokenRequest.headers['authorization'], 'Bearer user-session', reason: 'auth for YOUR backend only');

    final upload = requests[1];
    expect(upload.method, 'POST');
    expect(upload.url.toString(), 'https://api.example.com/api/v1/upload');
    expect(upload.headers['x-upload-token'], 'tok_1');
    expect(upload.headers.containsKey('authorization'), isFalse);
    expect(upload.headers['content-type'], startsWith('multipart/form-data; boundary='));
    expect(latin1.decode(upload.bodyBytes), contains('name="folder"\r\n\r\nuploads\r\n'));

    expect(asset.id, 'a1');
    expect(ratios.first, 0);
    expect(ratios.last, 1);
  });

  test('falls back to apiUrl when the token response has no uploadUrl', () async {
    final requests = <http.Request>[];
    final uploader = CloudMediaUploader(
      tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'),
      apiUrl: 'https://api.example.com',
      httpClient: backend(requests, token: {'token': 'tok_2', 'expiresAt': '2026-01-01T00:00:00.000Z'}),
    );
    await uploader.upload(UploadSource.bytes([1, 2, 3], 'a.png'));
    expect(requests[1].url.toString(), 'https://api.example.com/api/v1/upload');
    expect(requests[1].headers['x-upload-token'], 'tok_2');
  });

  test('backend refusal surfaces as CloudMediaException with the status code', () async {
    final uploader = CloudMediaUploader(
      tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'),
      httpClient: backend([], tokenStatus: 401),
    );
    await expectLater(
      uploader.upload(UploadSource.bytes([1], 'a.png')),
      throwsA(isA<CloudMediaException>().having((e) => e.statusCode, 'statusCode', 401)),
    );
  });

  test('getToken overrides the endpoint', () async {
    final requests = <http.Request>[];
    final uploader = CloudMediaUploader(
      getToken: (file) async => UploadTokenResponse(token: 'custom', uploadUrl: 'https://api.example.com/api/v1/upload'),
      httpClient: backend(requests),
    );
    await uploader.upload(UploadSource.bytes([1], 'a.png'));
    expect(requests.single.headers['x-upload-token'], 'custom');
  });

  test('CloudMediaUploadController tracks status, progress and errors', () async {
    final ok = CloudMediaUploadController(CloudMediaUploader(
      tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'),
      httpClient: backend([]),
    ));
    final statuses = <CloudMediaUploadStatus>[];
    ok.addListener(() => statuses.add(ok.status));
    final asset = await ok.upload(UploadSource.bytes([1, 2], 'a.png'));
    expect(asset!.id, 'a1');
    expect(ok.status, CloudMediaUploadStatus.success);
    expect(ok.progress, 1);
    expect(statuses.first, CloudMediaUploadStatus.uploading);
    expect(statuses.last, CloudMediaUploadStatus.success);

    final failing = CloudMediaUploadController(CloudMediaUploader(
      tokenEndpoint: Uri.parse('https://app.example.com/api/upload-token'),
      httpClient: backend([], tokenStatus: 403),
    ));
    expect(await failing.upload(UploadSource.bytes([1], 'a.png')), isNull);
    expect(failing.status, CloudMediaUploadStatus.failure);
    expect(failing.error!.statusCode, 403);
    failing.reset();
    expect(failing.status, CloudMediaUploadStatus.idle);
  });
}
