// Server-side / CLI example: upload, list, build URLs, sign a URL, delete.
//
//   export CLOUDMEDIA_API_URL=http://localhost:4000
//   export CLOUDMEDIA_MEDIA_URL=http://localhost:4100
//   export CLOUDMEDIA_CLOUD_NAME=demo
//   export CLOUDMEDIA_API_KEY=cm_live_...
//   export CLOUDMEDIA_API_SECRET=...          # server-side only, never in apps
//   dart run example/main.dart path/to/photo.jpg
import 'dart:io';

import 'package:cloudmedia/cloudmedia.dart';

Future<void> main(List<String> args) async {
  if (args.isEmpty) {
    stderr.writeln('usage: dart run example/main.dart <file>');
    exitCode = 64;
    return;
  }
  final cm = CloudMedia.fromEnv();
  try {
    // 1. Upload (files > 32 MiB automatically use a resumable session).
    final asset = await cm.upload(
      UploadSource.path(args.first),
      UploadOptions(
        folder: 'examples/dart',
        tags: const ['example', 'dart'],
        eager: const [
          {'width': 400, 'crop': 'fill', 'format': 'webp'},
        ],
        onProgress: (p) =>
            stdout.write('\ruploading ${(p.ratio * 100).toStringAsFixed(0)}%'),
      ),
    );
    stdout.writeln(
      '\nuploaded ${asset.id} as ${asset.publicId} (${asset.category}, ${asset.size} bytes)',
    );

    // 2. List the folder (auto-pagination).
    await for (final a in cm.assets.iterate(
      const AssetListParams(folder: 'examples/dart', pageSize: 50),
    )) {
      stdout.writeln(
        '  - ${a.publicId} ${a.width ?? '-'}x${a.height ?? '-'} ${a.status}',
      );
    }

    // 3. Delivery URLs (no network).
    stdout.writeln(
      'url:    ${cm.url(asset.publicId, {
            'width': 600,
            'crop': 'fill',
            'gravity': 'auto',
            'format': 'webp'
          })}',
    );
    stdout.writeln(
      'srcset: ${cm.srcset(asset.publicId, {
            'widths': [320, 640, 1280],
            'quality': 'auto',
          })}',
    );

    // 4. Signed URL, valid for 10 minutes (for SIGNED / PRIVATE assets).
    stdout.writeln(
      'signed: ${cm.signedUrl(asset.publicId, {
            'expiresIn': const Duration(minutes: 10)
          })}',
    );

    // 5. Delete (recycle bin), then purge permanently.
    await cm.assets.delete(asset.id);
    await cm.assets.purge(asset.id);
    stdout.writeln('deleted ${asset.id}');
  } on CloudMediaException catch (e) {
    stderr.writeln('CloudMedia error: $e');
    exitCode = 1;
  } finally {
    cm.close();
  }
}
