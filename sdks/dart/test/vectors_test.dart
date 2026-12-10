// Cross-language contract: asserts EVERY case of sdks/test-vectors.json.
// Run from the package root (sdks/dart): `dart test`.
import 'dart:convert';
import 'dart:io';

import 'package:cloudmedia/cloudmedia.dart';
import 'package:test/test.dart';

Map<String, dynamic> _loadVectors() {
  // Tests run with cwd = package root (sdks/dart); the other candidates help IDE runners.
  for (final candidate in [
    '../test-vectors.json',
    '../../test-vectors.json',
    'sdks/test-vectors.json',
  ]) {
    final file = File(candidate);
    if (file.existsSync()) {
      return jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
    }
  }
  throw StateError(
    'sdks/test-vectors.json not found: run `dart test` from sdks/dart',
  );
}

List<Map<String, dynamic>> _cases(Object? list) =>
    (list as List).cast<Map<String, dynamic>>();

void main() {
  final vectors = _loadVectors();
  final base = vectors['config'] as Map<String, dynamic>;

  UrlConfig configFor(Map<String, dynamic> testCase) {
    final merged = <String, dynamic>{...base};
    final override = testCase['config'];
    if (override is Map) merged.addAll(override.cast<String, dynamic>());
    return UrlConfig(
      mediaUrl: merged['mediaUrl'] as String?,
      cloudName: merged['cloudName'] as String?,
      apiKey: merged['apiKey'] as String?,
      apiSecret: merged['apiSecret'] as String?,
    );
  }

  CloudMedia clientFor(Map<String, dynamic> testCase) {
    final c = configFor(testCase);
    return CloudMedia(
      mediaUrl: c.mediaUrl,
      cloudName: c.cloudName,
      apiKey: c.apiKey,
      apiSecret: c.apiSecret,
    );
  }

  group('transformations', () {
    final cases = _cases(vectors['transformations']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        expect(Transformation.build(c['options']), c['expected']);
        expect(buildTransformation(c['options']), c['expected']);
      });
    }
  });

  group('transformationErrors', () {
    final cases = _cases(vectors['transformationErrors']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        expect(
          () => Transformation.build(c['options']),
          throwsA(isA<TransformationException>()),
        );
      });
    }
  });

  group('urls', () {
    final cases = _cases(vectors['urls']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        final options = c['options'] as Map<String, dynamic>;
        final publicId = c['publicId'] as String;
        expect(buildUrl(configFor(c), publicId, options), c['expected']);
        expect(clientFor(c).url(publicId, options), c['expected']);
      });
    }
  });

  group('signedUrls', () {
    final cases = _cases(vectors['signedUrls']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        final config = configFor(c);
        final options = c['options'] as Map<String, dynamic>;
        final publicId = c['publicId'] as String;
        final exp = options['expiresAt'] as int;

        final url = buildUrl(config, publicId, options);
        expect(url, c['expected']);
        expect(Uri.parse(url).path, c['path']);
        expect(
          deliverySignaturePayload(c['path'] as String, exp, config.apiKey),
          c['payload'],
        );
        expect(
          signDeliveryPayload(c['payload'] as String, config.apiSecret!),
          c['signature'],
        );

        // signedUrl() signs without the `signed` flag.
        final unsignedOptions = Map<String, Object?>.of(options)
          ..remove('signed');
        expect(
          buildSignedUrl(config, publicId, unsignedOptions),
          c['expected'],
        );
        expect(
          clientFor(c).signedUrl(publicId, unsignedOptions),
          c['expected'],
        );
        expect(clientFor(c).url(publicId, options), c['expected']);
      });
    }
  });

  group('uploadSignatures', () {
    final cases = _cases(vectors['uploadSignatures']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        final params = c['params'] as Map<String, dynamic>;
        expect(uploadSignaturePayload(params), c['payload']);

        final signed = signUploadParams(
          params,
          apiKey: base['apiKey'] as String,
          apiSecret: base['apiSecret'] as String,
        );
        expect(signed['signature'], c['signature']);
        expect(signed, equals(c['signedParams']));

        final viaClient = CloudMedia(
          apiKey: base['apiKey'] as String,
          apiSecret: base['apiSecret'] as String,
        ).signUploadParams(params);
        expect(viaClient, equals(c['signedParams']));
      });
    }
  });

  group('webhooks', () {
    final webhooks = vectors['webhooks'] as Map<String, dynamic>;
    final secret = webhooks['secret'] as String;
    final defaultTolerance = webhooks['defaultTolerance'] as int;
    final cases = _cases(webhooks['cases']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    test(
      'default tolerance matches',
      () => expect(defaultWebhookTolerance.inSeconds, defaultTolerance),
    );
    for (final c in cases) {
      test(c['name'] as String, () {
        final body = c['body'] as String;
        final header = c['header'] as String;
        final valid = c['valid'] as bool;
        final now = DateTime.fromMillisecondsSinceEpoch(
          (c['now'] as int) * 1000,
          isUtc: true,
        );
        final tolerance = Duration(
          seconds: (c['tolerance'] as int?) ?? defaultTolerance,
        );

        expect(
          verifyWebhookSignature(
            body,
            header,
            secret,
            tolerance: tolerance,
            now: now,
          ),
          valid,
        );
        expect(
          verifyWebhookSignature(
            utf8.encode(body),
            header,
            secret,
            tolerance: tolerance,
            now: now,
          ),
          valid,
          reason: 'raw bytes must verify like the string',
        );
        if (valid) {
          final event = constructWebhookEvent(
            body,
            header,
            secret,
            tolerance: tolerance,
            now: now,
          );
          expect(event.id, 'evt_1');
          expect(event.event, 'asset.uploaded');
          expect(event.projectId, 'p1');
          expect(event.dataMap['filename'], 'café.jpg');
        } else {
          expect(
            () => constructWebhookEvent(
              body,
              header,
              secret,
              tolerance: tolerance,
              now: now,
            ),
            throwsA(isA<WebhookSignatureException>()),
          );
        }
      });
    }
  });

  group('srcsets', () {
    final cases = _cases(vectors['srcsets']);
    test('vector file has cases', () => expect(cases, isNotEmpty));
    for (final c in cases) {
      test(c['name'] as String, () {
        final options = c['options'] as Map<String, dynamic>;
        final publicId = c['publicId'] as String;
        expect(buildSrcset(configFor(c), publicId, options), c['expected']);
        expect(clientFor(c).srcset(publicId, options), c['expected']);
      });
    }
  });
}
