// Pure URL-selection logic (no widgets).
import 'package:cloudmedia_flutter/cloudmedia_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

const media = 'https://media.example.com';

void main() {
  group('pickResponsiveWidth', () {
    test('smallest default width >= layout width × dpr', () {
      expect(pickResponsiveWidth(300, 2), 640);
      expect(pickResponsiveWidth(320, 1), 320);
      expect(pickResponsiveWidth(321, 1), 480);
      expect(pickResponsiveWidth(375, 3), 1280);
      expect(pickResponsiveWidth(400, 2.625), 1280);
      expect(pickResponsiveWidth(1, 1), 320);
    });

    test('largest candidate when nothing is big enough or the layout is unknown', () {
      expect(pickResponsiveWidth(5000, 1), 1920);
      expect(pickResponsiveWidth(double.infinity, 1), 1920);
      expect(pickResponsiveWidth(0, 2), 1920);
    });

    test('tolerates float noise and bad dpr values', () {
      expect(pickResponsiveWidth(640 / 3, 3), 640);
      expect(pickResponsiveWidth(300, 0), 320);
      expect(pickResponsiveWidth(300, double.nan), 320);
    });

    test('custom widths are rounded, de-duplicated and sorted', () {
      expect(pickResponsiveWidth(150, 1, widths: [200, 100, 100]), 200);
      expect(() => pickResponsiveWidth(150, 1, widths: [0, -1]), throwsArgumentError);
    });
  });

  group('cloudMediaImageUrl', () {
    test('auto quality / format without a width', () {
      expect(cloudMediaImageUrl(mediaUrl: media, cloudName: 'demo', publicId: 'products/shoe'),
          '$media/demo/q_auto,f_auto/products/shoe');
      expect(cloudMediaImageUrl(mediaUrl: media, cloudName: 'demo', publicId: 'p', autoFormat: false), '$media/demo/p');
    });

    test('width without an options step appends c_limit', () {
      expect(cloudMediaImageUrl(mediaUrl: media, cloudName: 'demo', publicId: 'p', width: 640),
          '$media/demo/w_640,c_limit,q_auto,f_auto/p');
      expect(cloudMediaImageUrl(mediaUrl: media, cloudName: 'demo', publicId: 'p', transformation: 'e_grayscale', width: 640),
          '$media/demo/e_grayscale/w_640,c_limit,q_auto,f_auto/p');
    });

    test('width goes into the last options step and scales a pixel height', () {
      expect(
        cloudMediaImageUrl(
          mediaUrl: media,
          cloudName: 'demo',
          publicId: 'p',
          transformation: const {'crop': 'fill', 'width': 600, 'height': 400},
          width: 640,
        ),
        '$media/demo/w_640,h_427,c_fill,q_auto,f_auto/p',
      );
      expect(
        cloudMediaImageUrl(
          mediaUrl: media,
          cloudName: 'demo',
          publicId: 'p',
          transformation: const TransformationOptions(quality: 60, crop: 'fit'),
          width: 480,
        ),
        '$media/demo/w_480,c_fit,q_60,f_auto/p',
      );
    });

    test('an extension disables f_auto; version and category are kept', () {
      expect(
        cloudMediaImageUrl(
            mediaUrl: media, cloudName: 'demo', publicId: 'p', format: 'webp', version: 3, category: 'image', width: 320),
        '$media/demo/images/w_320,c_limit,q_auto/v3/p.webp',
      );
    });

    test('responsiveImageUrl combines both', () {
      expect(
        responsiveImageUrl(mediaUrl: media, cloudName: 'demo', publicId: 'p', layoutWidth: 300, devicePixelRatio: 2),
        '$media/demo/w_640,c_limit,q_auto,f_auto/p',
      );
    });

    test('custom domain without cloud name', () {
      expect(cloudMediaImageUrl(mediaUrl: 'https://img.customer.com/', publicId: 'p', width: 320, autoFormat: false),
          'https://img.customer.com/w_320,c_limit/p');
    });
  });

  group('cloudMediaVideoPosterUrl', () {
    test('frame at 0 s as jpg (same as the shared "video poster" vector)', () {
      expect(cloudMediaVideoPosterUrl(mediaUrl: media, cloudName: 'demo', publicId: 'clip'),
          '$media/demo/videos/so_0,f_jpg/clip.jpg');
    });

    test('offset, width and format', () {
      expect(cloudMediaVideoPosterUrl(mediaUrl: media, cloudName: 'demo', publicId: 'clip', offset: 2.5, width: 640),
          '$media/demo/videos/w_640,so_2.5,f_jpg/clip.jpg');
      expect(cloudMediaVideoPosterUrl(mediaUrl: media, cloudName: 'demo', publicId: 'clip', format: 'webp'),
          '$media/demo/videos/so_0,f_webp/clip.webp');
    });
  });
}
