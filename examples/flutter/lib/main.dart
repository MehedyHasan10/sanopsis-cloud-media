// CloudMedia Flutter example: a responsive gallery plus uploads through a backend-issued token.
//
// Only PUBLIC configuration is compiled into the app (via --dart-define). CLOUDMEDIA_API_KEY and
// CLOUDMEDIA_API_SECRET live exclusively on the backend behind UPLOAD_TOKEN_ENDPOINT.
import 'package:cloudmedia_flutter/cloudmedia_flutter.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

const mediaUrl = String.fromEnvironment('CLOUDMEDIA_MEDIA_URL');
const cloudName = String.fromEnvironment('CLOUDMEDIA_CLOUD_NAME');
const tokenEndpoint = String.fromEnvironment('UPLOAD_TOKEN_ENDPOINT');

/// Optional public API origin, only used when the token response carries no `uploadUrl`.
const apiUrl = String.fromEnvironment('CLOUDMEDIA_API_URL');

/// Comma-separated public ids shown at start-up.
const demoPublicIds = String.fromEnvironment('CLOUDMEDIA_DEMO_PUBLIC_IDS', defaultValue: 'sample');

String? _nonEmpty(String value) => value.isEmpty ? null : value;

void main() => runApp(const ExampleApp());

class ExampleApp extends StatelessWidget {
  const ExampleApp({super.key});

  @override
  Widget build(BuildContext context) {
    final app = MaterialApp(
      title: 'CloudMedia',
      theme: ThemeData(colorSchemeSeed: const Color(0xFF4F46E5), useMaterial3: true),
      home: mediaUrl.isEmpty ? const MissingConfigPage() : const GalleryPage(),
    );
    if (mediaUrl.isEmpty) return app;
    return CloudMediaConfigScope(
      mediaUrl: mediaUrl,
      cloudName: _nonEmpty(cloudName),
      apiUrl: _nonEmpty(apiUrl),
      tokenEndpoint: tokenEndpoint.isEmpty ? null : Uri.parse(tokenEndpoint),
      child: app,
    );
  }
}

class GalleryPage extends StatefulWidget {
  const GalleryPage({super.key});

  @override
  State<GalleryPage> createState() => _GalleryPageState();
}

class _GalleryPageState extends State<GalleryPage> {
  final List<String> _publicIds =
      demoPublicIds.split(',').map((id) => id.trim()).where((id) => id.isNotEmpty).toList();

  /// Null when UPLOAD_TOKEN_ENDPOINT is not configured (upload button disabled).
  final CloudMediaUploadController? _upload = tokenEndpoint.isEmpty
      ? null
      : CloudMediaUploadController(CloudMediaUploader(
          tokenEndpoint: Uri.parse(tokenEndpoint),
          apiUrl: _nonEmpty(apiUrl),
          defaultOptions: const UploadOptions(folder: 'flutter-example', tags: ['flutter-example']),
        ));

  @override
  void dispose() {
    _upload?.uploader.close();
    _upload?.dispose();
    super.dispose();
  }

  Future<void> _pickAndUpload() async {
    final controller = _upload;
    if (controller == null || controller.isUploading) return;
    final picked = await ImagePicker().pickImage(source: ImageSource.gallery);
    if (picked == null) return;
    final size = await picked.length();
    final source = UploadSource.stream(
      () => picked.openRead(),
      size,
      picked.name,
      contentType: picked.mimeType,
      openRange: (start, end) => picked.openRead(start, end),
    );
    final asset = await controller.upload(source);
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    if (asset != null) {
      setState(() => _publicIds.insert(0, asset.publicId));
      messenger.showSnackBar(SnackBar(content: Text('Uploaded ${asset.publicId} (${asset.status})')));
    } else {
      messenger.showSnackBar(SnackBar(content: Text('Upload failed: ${controller.error?.message}')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final controller = _upload;
    return Scaffold(
      appBar: AppBar(
        title: const Text('CloudMedia gallery'),
        bottom: controller == null
            ? null
            : PreferredSize(
                preferredSize: const Size.fromHeight(4),
                child: AnimatedBuilder(
                  animation: controller,
                  builder: (context, _) => controller.isUploading
                      ? LinearProgressIndicator(value: controller.progress)
                      : const SizedBox(height: 4),
                ),
              ),
      ),
      body: _publicIds.isEmpty
          ? const Center(child: Text('No images yet. Upload one!'))
          : GridView.builder(
              padding: const EdgeInsets.all(8),
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                maxCrossAxisExtent: 220,
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
              ),
              itemCount: _publicIds.length,
              itemBuilder: (context, index) {
                final publicId = _publicIds[index];
                return InkWell(
                  onTap: () => Navigator.of(context)
                      .push(MaterialPageRoute<void>(builder: (_) => DetailPage(publicId: publicId))),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: CloudMediaImage(
                      publicId: publicId,
                      // Square thumbnails cropped around the subject; the width is picked from
                      // the tile size × device pixel ratio.
                      transformation: const {'crop': 'fill', 'gravity': 'auto', 'aspectRatio': '1:1'},
                      fit: BoxFit.cover,
                      placeholder: const ColoredBox(color: Color(0x11000000)),
                      semanticLabel: publicId,
                    ),
                  ),
                );
              },
            ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: controller == null ? null : _pickAndUpload,
        icon: const Icon(Icons.cloud_upload_outlined),
        label: Text(controller == null ? 'Set UPLOAD_TOKEN_ENDPOINT' : 'Upload'),
      ),
    );
  }
}

class DetailPage extends StatelessWidget {
  const DetailPage({super.key, required this.publicId});

  final String publicId;

  @override
  Widget build(BuildContext context) {
    final scope = CloudMediaConfigScope.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(publicId)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          CloudMediaImage(
            publicId: publicId,
            transformation: const {'crop': 'limit'},
            fit: BoxFit.contain,
            placeholder: const AspectRatio(aspectRatio: 4 / 3, child: ColoredBox(color: Color(0x11000000))),
          ),
          const SizedBox(height: 16),
          const Text('Delivery URLs (no secret needed):'),
          SelectableText(scope.url(publicId, {'width': 800, 'crop': 'limit', 'quality': 'auto', 'format': 'webp'})),
          const SizedBox(height: 8),
          SelectableText(scope.url(publicId, {'width': 400, 'effect': 'grayscale', 'radius': 'max', 'format': 'png'})),
        ],
      ),
    );
  }
}

class MissingConfigPage extends StatelessWidget {
  const MissingConfigPage({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(
        body: Padding(
          padding: EdgeInsets.all(24),
          child: Center(
            child: Text(
              'Run with --dart-define=CLOUDMEDIA_MEDIA_URL=… --dart-define=CLOUDMEDIA_CLOUD_NAME=… '
              '--dart-define=UPLOAD_TOKEN_ENDPOINT=… (see examples/flutter/README.md).',
              textAlign: TextAlign.center,
            ),
          ),
        ),
      );
}
