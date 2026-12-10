// Edge cases of transformations, URLs, srcset and signing beyond the shared vectors.
import 'package:cloudmedia/cloudmedia.dart';
import 'package:test/test.dart';

const config = UrlConfig(
  mediaUrl: 'https://media.example.com',
  cloudName: 'demo',
  apiKey: 'cm_test_key',
  apiSecret: 'cm_test_secret_0123456789',
);

Matcher throwsTransformation() => throwsA(isA<TransformationException>());

void main() {
  group('number formatting', () {
    test('integral doubles print as integers', () {
      expect(Transformation.build({'width': 2.0}), 'w_2');
      expect(
        Transformation.build({'width': 500.0, 'height': 300}),
        'w_500,h_300',
      );
    });

    test('rounds half-up to 4 decimals and strips zeros', () {
      expect(Transformation.build({'duration': 16 / 9}), 'du_1.7778');
      expect(Transformation.build({'duration': 2.71828}), 'du_2.7183');
      expect(Transformation.build({'width': 0.1 + 0.2}), 'w_0.3');
      expect(Transformation.build({'width': 0.25}), 'w_0.25');
      expect(Transformation.build({'aspectRatio': 1.5}), 'ar_1.5');
    });

    test('small negatives keep their sign, rounding to zero gives 0', () {
      expect(Transformation.build({'duration': -0.0005}), 'du_-0.0005');
      expect(Transformation.build({'x': -0.5}), 'x_-0.5');
      expect(Transformation.build({'x': -0.00004}), 'x_0');
      expect(Transformation.build({'x': 0.00004}), 'x_0');
    });

    test('numeric strings are accepted, garbage is rejected', () {
      expect(Transformation.build({'width': ' 640 '}), 'w_640');
      expect(Transformation.build({'width': '1e3'}), 'w_1000');
      expect(
        () => Transformation.build({'width': 'wide'}),
        throwsTransformation(),
      );
      expect(() => Transformation.build({'width': ''}), throwsTransformation());
      expect(
        () => Transformation.build({'width': true}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'width': double.infinity}),
        throwsTransformation(),
      );
    });

    test('effect values and border widths print like JS String(n)', () {
      expect(
        Transformation.build({
          'effect': {'name': 'blur', 'value': 300.0},
        }),
        'e_blur:300',
      );
      expect(
        Transformation.build({'effect': 'brightness:-20'}),
        'e_brightness:-20',
      );
      expect(
        Transformation.build({
          'border': {'width': 4.0, 'color': 'red'},
        }),
        'bo_4_rgb:ff0000',
      );
    });
  });

  group('options', () {
    test('canonical order regardless of key order', () {
      expect(
        Transformation.build({
          'format': 'webp',
          'flags': 'progressive',
          'dpr': 2,
          'quality': 80,
          'width': 10,
        }),
        'w_10,dpr_2,q_80,f_webp,fl_progressive',
      );
    });

    test('colors', () {
      expect(Transformation.build({'background': 'Indigo'}), 'bg_rgb:4f46e5');
      expect(Transformation.build({'background': 'grey'}), 'bg_rgb:808080');
      expect(
        Transformation.build({'background': '#ABCDEF80'}),
        'bg_rgb:abcdef80',
      );
      expect(Transformation.build({'background': 'RGB:abc'}), 'bg_rgb:aabbcc');
      expect(Transformation.build({'background': 'ff0000'}), 'bg_rgb:ff0000');
      expect(
        () => Transformation.build({'background': '#12345'}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'background': 'ggg'}),
        throwsTransformation(),
      );
      expect(Transformation.parseColor('white'), '#ffffff');
    });

    test('effects', () {
      expect(Transformation.build({'effect': 'blur:'}), 'e_blur:100');
      expect(Transformation.build({'effect': 'negate'}), 'e_negate');
      expect(Transformation.build({'effect': 'trim'}), 'e_trim:10');
      expect(
        Transformation.build({
          'effect': 'hue',
          'effects': ['contrast'],
        }),
        'e_hue:90.contrast:20',
      );
      expect(
        () => Transformation.build({'effect': 'negate:3'}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'effect': 'blur:x'}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'effect': 42}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({
          'effect': 'blur',
          'effects': ['blur:300'],
        }),
        throwsTransformation(),
      );
    });

    test('aspect ratio', () {
      expect(Transformation.build({'aspectRatio': '1.5'}), 'ar_1.5');
      expect(Transformation.build({'aspectRatio': ' 21:9 '}), 'ar_2.3333');
      expect(
        () => Transformation.build({'aspectRatio': '16:0'}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'aspectRatio': 0}),
        throwsTransformation(),
      );
      expect(
        () => Transformation.build({'aspectRatio': -1}),
        throwsTransformation(),
      );
    });

    test('bitrate', () {
      expect(Transformation.build({'bitrate': 2000000}), 'br_2m');
      expect(Transformation.build({'bitrate': '800K'}), 'br_800k');
      expect(Transformation.build({'bitrate': '64500'}), 'br_64500');
      expect(
        () => Transformation.build({'bitrate': '2 mbps'}),
        throwsTransformation(),
      );
    });

    test('flags as dotted string or list', () {
      expect(
        Transformation.build({'flags': 'progressive.attachment'}),
        'fl_attachment.progressive',
      );
      expect(Transformation.build({'flags': <String>[]}), '');
    });

    test('named must be alone, null siblings are ignored', () {
      expect(
        Transformation.build({'named': 'thumb', 'width': null}),
        't_thumb',
      );
      expect(
        () => Transformation.build({'named': 'thumb', 'crop': 'fill'}),
        throwsTransformation(),
      );
    });

    test('overlays, watermark and text', () {
      expect(
        Transformation.build({
          'overlay': {'public_id': 'a/b', 'x': 5},
        }),
        'l_a:b,lx_5',
      );
      expect(
        Transformation.build({
          'watermark': {'publicId': 'x/y/z', 'scale': 0.5},
        }),
        'wm_x:y:z,wms_0.5',
      );
      expect(
        Transformation.build({
          'text': {'text': 'a b', 'font': 'Open Sans', 'color': 'white'},
        }),
        'tx_a%20b,txc_rgb:ffffff,txf_Open%20Sans',
      );
      expect(
        () => Transformation.build({
          'watermark': {'gravity': 'north'},
        }),
        throwsTransformation(),
      );
      expect(() => Transformation.build({'text': ''}), throwsTransformation());
      expect(
        () => Transformation.build({'border': '4'}),
        throwsTransformation(),
      );
    });

    test('snake_case aliases', () {
      expect(
        Transformation.build({
          'aspect_ratio': '4:3',
          'start_offset': 1,
          'video_codec': 'vp9',
        }),
        'ar_1.3333,so_1,vc_vp9',
      );
      expect(
        () => Transformation.build({'aspectRatio': 1, 'aspect_ratio': 2}),
        throwsTransformation(),
      );
    });

    test('unknown option and non-map step', () {
      expect(
        () => Transformation.build({'colour': 'red'}),
        throwsTransformation(),
      );
      expect(() => Transformation.build([42]), throwsTransformation());
    });

    test('typed TransformationOptions', () {
      expect(
        Transformation.build(
          const TransformationOptions(
            width: 500,
            crop: 'fill',
            quality: 'auto',
          ),
        ),
        'w_500,c_fill,q_auto',
      );
      expect(
        Transformation.build([
          const TransformationOptions(width: 800, crop: 'limit'),
          'e_grayscale',
        ]),
        'w_800,c_limit/e_grayscale',
      );
      expect(const TransformationOptions(width: 1).toMap(), {'width': 1});
    });

    test('raw strings are trimmed, empty steps dropped', () {
      expect(Transformation.build('/w_100/'), 'w_100');
      expect(
        Transformation.build([
          '',
          '//',
          {'width': 1},
        ]),
        'w_1',
      );
      expect(Transformation.build(null), '');
      expect(Transformation.build(<Object>[]), '');
    });
  });

  group('url()', () {
    test('format is an extension only (jpeg → jpg, lower-cased)', () {
      expect(
        buildUrl(config, 'x', {'format': 'JPEG'}),
        'https://media.example.com/demo/x.jpg',
      );
    });

    test('version forms', () {
      expect(
        buildUrl(config, 'x', {'version': 'V7'}),
        'https://media.example.com/demo/v7/x',
      );
      expect(
        buildUrl(config, 'x', {'version': 0}),
        'https://media.example.com/demo/x',
      );
      expect(
        buildUrl(config, 'x', {'version': ''}),
        'https://media.example.com/demo/x',
      );
      expect(
        () => buildUrl(config, 'x', {'version': -1}),
        throwsTransformation(),
      );
      expect(
        () => buildUrl(config, 'x', {'version': 1.5}),
        throwsTransformation(),
      );
      expect(
        () => buildUrl(config, 'x', {'version': 'latest'}),
        throwsTransformation(),
      );
    });

    test('public id: leading slashes dropped, segments encoded', () {
      expect(
        buildUrl(config, '/folder/my file#1', {}),
        'https://media.example.com/demo/folder/my%20file%231',
      );
      expect(
        buildUrl(config, 'café/ünï', {}),
        'https://media.example.com/demo/caf%C3%A9/%C3%BCn%C3%AF',
      );
    });

    test('categories', () {
      expect(
        buildUrl(config, 'a', {'resourceType': 'FILES'}),
        'https://media.example.com/demo/files/a',
      );
      expect(
        buildUrl(config, 'a', {'resource_type': 'documents'}),
        'https://media.example.com/demo/documents/a',
      );
      expect(
        buildUrl(config, 'a', {'category': 'AUDIO'}),
        'https://media.example.com/demo/audio/a',
      );
      expect(
        () => buildUrl(config, 'a', {'category': 'pictures'}),
        throwsTransformation(),
      );
      expect(normalizeCategory('Videos'), 'VIDEO');
      expect(normalizeCategory(null), isNull);
    });

    test('transformation list plus inline options', () {
      expect(
        buildUrl(config, 'a', {
          'transformation': [
            {'width': 100},
            'e_sepia:50',
          ],
          'radius': 'max',
        }),
        'https://media.example.com/demo/w_100/e_sepia:50/r_max/a',
      );
    });

    test('errors', () {
      expect(() => buildUrl(config, 'a', {'widht': 1}), throwsTransformation());
      expect(() => buildUrl(config, '', {}), throwsTransformation());
      expect(
        () => buildUrl(const UrlConfig(cloudName: 'demo'), 'a', {}),
        throwsA(isA<ConfigurationException>()),
      );
    });

    test('download without signing', () {
      expect(
        buildUrl(config, 'a', {'download': true, 'format': 'pdf'}),
        'https://media.example.com/demo/a.pdf?dl=1',
      );
      expect(
        buildUrl(config, 'a', {'download': false}),
        'https://media.example.com/demo/a',
      );
    });
  });

  group('signed URLs', () {
    final now = DateTime.fromMillisecondsSinceEpoch(
      1767225600 * 1000,
      isUtc: true,
    );

    test('expiresIn defaults to 3600 s from now', () {
      final url = buildSignedUrl(config, 'a', {}, now: now);
      expect(Uri.parse(url).queryParameters['exp'], '${1767225600 + 3600}');
      expect(Uri.parse(url).queryParameters['key'], 'cm_test_key');
    });

    test('expiresIn as seconds or Duration; expiresAt as DateTime wins', () {
      expect(
        Uri.parse(buildSignedUrl(config, 'a', {'expiresIn': 60}, now: now))
            .queryParameters['exp'],
        '1767225660',
      );
      expect(
        Uri.parse(
          buildSignedUrl(
              config,
              'a',
              {
                'expiresIn': const Duration(minutes: 2),
              },
              now: now),
        ).queryParameters['exp'],
        '1767225720',
      );
      expect(
        Uri.parse(
          buildSignedUrl(
              config,
              'a',
              {
                'expiresIn': 60,
                'expiresAt': now.add(const Duration(days: 1)),
              },
              now: now),
        ).queryParameters['exp'],
        '${1767225600 + 86400}',
      );
    });

    test('signature covers the path with the media path prefix', () {
      const prefixed = UrlConfig(
        mediaUrl: 'https://cdn.example.com/media/',
        cloudName: 'demo',
        apiKey: 'k',
        apiSecret: 's',
      );
      final url = buildSignedUrl(prefixed, 'p', {'expiresAt': 100});
      final sig = signDeliveryPayload(
        deliverySignaturePayload('/media/demo/p', 100, 'k'),
        's',
      );
      expect(
        url,
        'https://cdn.example.com/media/demo/p?exp=100&sig=$sig&key=k',
      );
      expect(sig, isNot(contains('=')));
    });

    test('needs apiKey and apiSecret', () {
      const noSecret = UrlConfig(
        mediaUrl: 'https://media.example.com',
        cloudName: 'demo',
        apiKey: 'k',
      );
      expect(
        () => buildSignedUrl(noSecret, 'a', {}),
        throwsA(isA<ConfigurationException>()),
      );
      expect(
        () => buildUrl(noSecret, 'a', {'signed': true}),
        throwsA(isA<ConfigurationException>()),
      );
    });
  });

  group('withWidth / srcset', () {
    test('appends a c_limit step after a string chain', () {
      final o = withWidth({
        'transformation': ['e_grayscale'],
      }, 300);
      expect(
        buildUrl(config, 'a', o),
        'https://media.example.com/demo/e_grayscale/w_300,c_limit/a',
      );
    });

    test('scales the last map of a chain', () {
      final o = withWidth({
        'transformation': [
          'e_grayscale',
          {'width': 400, 'height': 300, 'crop': 'fill'},
        ],
      }, 200);
      expect(
        buildUrl(config, 'a', o),
        'https://media.example.com/demo/e_grayscale/w_200,h_150,c_fill/a',
      );
    });

    test('scales typed options and string dimensions', () {
      final o = withWidth({
        'transformation': const TransformationOptions(
          width: '1000',
          height: '500',
        ),
      }, 300);
      expect(
        buildUrl(config, 'a', o),
        'https://media.example.com/demo/w_300,h_150/a',
      );
    });

    test('does not scale fractional dimensions', () {
      final o = withWidth({'width': 0.5, 'height': 0.5}, 300);
      expect(
        buildUrl(config, 'a', o),
        'https://media.example.com/demo/w_300,h_0.5/a',
      );
    });

    test('default widths, rounding, dedupe and ordering', () {
      expect(
        buildSrcset(config, 'a', {}).split(', '),
        hasLength(defaultSrcsetWidths.length),
      );
      expect(normalizeSrcsetWidths([100.4, 100.6, 100, -5, 0, 50]), [
        50,
        100,
        101,
      ]);
      expect(
        buildSrcset(config, 'a', {
          'widths': [200, 100, 100],
        }),
        'https://media.example.com/demo/w_100,c_limit/a 100w, https://media.example.com/demo/w_200,c_limit/a 200w',
      );
    });
  });

  group('upload signatures', () {
    test('timestamp from now when absent; lists and booleans', () {
      final signed = signUploadParams(
        {
          'tags': ['a', 'b'],
          'overwrite': false,
          'empty': null,
        },
        apiKey: 'k',
        apiSecret: 's',
        now: DateTime.fromMillisecondsSinceEpoch(1700000000500, isUtc: true),
      );
      expect(signed['timestamp'], '1700000000');
      expect(signed['tags'], 'a,b');
      expect(signed['overwrite'], 'false');
      expect(signed.containsKey('empty'), isFalse);
      expect(signed['api_key'], 'k');
      expect(signed['signature'], matches(RegExp(r'^[0-9a-f]{64}$')));
    });

    test('explicit timestamp wins over params', () {
      final signed = signUploadParams(
        {'timestamp': 1},
        apiKey: 'k',
        apiSecret: 's',
        timestamp: 2,
      );
      expect(signed['timestamp'], '2');
    });

    test('needs credentials', () {
      expect(
        () => signUploadParams({}, apiKey: 'k', apiSecret: null),
        throwsA(isA<ConfigurationException>()),
      );
    });

    test('formValue', () {
      expect(formValue(2.0), '2');
      expect(formValue([1, 2.5, 'x']), '1,2.5,x');
      expect(formValue(true), 'true');
      expect(formValue(null), isNull);
    });
  });

  group('webhooks', () {
    test('signWebhookPayload round-trips', () {
      const body = '{"id":"evt_9","event":"asset.deleted","data":{}}';
      final header = signWebhookPayload(body, 'whsec', timestamp: 1000);
      final now = DateTime.fromMillisecondsSinceEpoch(1000 * 1000, isUtc: true);
      expect(verifyWebhookSignature(body, header, 'whsec', now: now), isTrue);
      expect(
        constructWebhookEvent(body, header, 'whsec', now: now).event,
        'asset.deleted',
      );
      expect(verifyWebhookSignature(body, header, 'other', now: now), isFalse);
    });

    test('header parsing', () {
      final sig = 'a' * 64;
      expect(parseWebhookSignatureHeader('t=1,v1=$sig,v0=zzz,x')!.signatures, [
        sig,
      ]);
      expect(
        parseWebhookSignatureHeader('t=1234567890123,v1=$sig'),
        isNull,
        reason: 't has more than 12 digits',
      );
      expect(parseWebhookSignatureHeader('t=1,v1=abc'), isNull);
      expect(parseWebhookSignatureHeader(null), isNull);
    });

    test('non-object JSON is rejected', () {
      final header = signWebhookPayload('[1]', 'whsec', timestamp: 5);
      final now = DateTime.fromMillisecondsSinceEpoch(5000, isUtc: true);
      expect(
        () => constructWebhookEvent('[1]', header, 'whsec', now: now),
        throwsA(isA<WebhookSignatureException>()),
      );
    });

    test('empty secret is a configuration error', () {
      expect(
        () => verifyWebhookSignature('{}', 't=1,v1=${'a' * 64}', ''),
        throwsA(isA<ConfigurationException>()),
      );
    });
  });
}
