import 'package:cloudmedia_flutter/cloudmedia_flutter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const media = 'https://media.example.com';

Widget harness(Widget child, {double dpr = 1.0, Size size = const Size(400, 800)}) => MediaQuery(
      data: MediaQueryData(size: size, devicePixelRatio: dpr),
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: CloudMediaConfigScope(mediaUrl: media, cloudName: 'demo', child: child),
      ),
    );

void main() {
  testWidgets('picks 640w for a 300 px slot at dpr 2', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      Center(
        child: SizedBox(
          width: 300,
          child: CloudMediaImage(
            publicId: 'products/shoe',
            builder: (context, u) {
              url = u;
              return const SizedBox();
            },
          ),
        ),
      ),
      dpr: 2,
    ));
    expect(url, '$media/demo/w_640,c_limit,q_auto,f_auto/products/shoe');
  });

  testWidgets('an explicit width smaller than the slot wins; transformation steps are scaled', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      Center(
        child: SizedBox(
          width: 1000,
          child: CloudMediaImage(
            publicId: 'p',
            width: 200,
            transformation: const {'crop': 'fill', 'width': 400, 'height': 300},
            builder: (context, u) {
              url = u;
              return const SizedBox();
            },
          ),
        ),
      ),
    ));
    expect(url, '$media/demo/w_320,h_240,c_fill,q_auto,f_auto/p');
  });

  testWidgets('unbounded width falls back to the screen width', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: CloudMediaImage(
          publicId: 'p',
          builder: (context, u) {
            url = u;
            return const SizedBox(width: 10, height: 10);
          },
        ),
      ),
      size: const Size(700, 900),
    ));
    expect(url, '$media/demo/w_768,c_limit,q_auto,f_auto/p');
  });

  testWidgets('responsive: false requests exactly the given width', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      CloudMediaImage(
        publicId: 'p',
        width: 250,
        responsive: false,
        format: 'png',
        builder: (context, u) {
          url = u;
          return const SizedBox();
        },
      ),
      dpr: 3,
    ));
    expect(url, '$media/demo/w_250,c_limit,q_auto/p.png');
  });

  testWidgets('renders Image.network with the resolved URL and WebP-friendly Accept header', (tester) async {
    await tester.pumpWidget(harness(
      Center(
        child: SizedBox(
          width: 300,
          child: CloudMediaImage(
            publicId: 'products/shoe',
            height: 200,
            fit: BoxFit.cover,
            errorBuilder: (context, error, stack) => const SizedBox(),
          ),
        ),
      ),
    ));
    final image = tester.widget<Image>(find.byType(Image));
    final provider = image.image as NetworkImage;
    expect(provider.url, '$media/demo/w_320,c_limit,q_auto,f_auto/products/shoe');
    expect(provider.headers, cloudMediaImageHeaders);
    expect(image.fit, BoxFit.cover);
  });

  testWidgets('video poster uses the videos type and a so_ frame step', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      Center(
        child: SizedBox(
          width: 300,
          child: CloudMediaVideoPoster(
            publicId: 'clip',
            offset: 1.5,
            builder: (context, u) {
              url = u;
              return const SizedBox();
            },
          ),
        ),
      ),
    ));
    expect(url, '$media/demo/videos/w_320,so_1.5,f_jpg/clip.jpg');
  });

  testWidgets('scope.url builds unsigned delivery URLs', (tester) async {
    String? url;
    await tester.pumpWidget(harness(Builder(builder: (context) {
      url = CloudMediaConfigScope.of(context).url('clip', {'category': 'video', 'format': 'm3u8'});
      return const SizedBox();
    })));
    expect(url, '$media/demo/videos/clip.m3u8');
  });

  testWidgets('without a scope or mediaUrl the widget reports a FlutterError', (tester) async {
    await tester.pumpWidget(const Directionality(
      textDirection: TextDirection.ltr,
      child: CloudMediaImage(publicId: 'p'),
    ));
    expect(tester.takeException(), isA<FlutterError>());
  });

  testWidgets('mediaUrl / cloudName props override the scope', (tester) async {
    String? url;
    await tester.pumpWidget(harness(
      CloudMediaImage(
        publicId: 'p',
        mediaUrl: 'https://img.customer.com',
        cloudName: '',
        responsive: false,
        autoFormat: false,
        builder: (context, u) {
          url = u;
          return const SizedBox();
        },
      ),
    ));
    expect(url, 'https://img.customer.com/p');
  });
}
