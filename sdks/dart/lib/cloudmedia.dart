/// Official Dart SDK for CloudMedia.
///
/// ```dart
/// import 'package:cloudmedia/cloudmedia.dart';
///
/// final cm = CloudMedia.fromEnv(); // server-side: CLOUDMEDIA_* env vars
/// final asset = await cm.upload(UploadSource.path('photo.jpg'),
///     const UploadOptions(folder: 'products', tags: ['shoes']));
/// print(cm.url(asset.publicId, {'width': 600, 'crop': 'fill', 'format': 'webp'}));
/// ```
///
/// SECURITY: the API secret is for servers only. Flutter / mobile / browser apps must get a
/// short-lived upload token from their backend (`createUploadToken`) and upload with
/// `uploadWithToken`; delivery URLs need no secret.
library;

export 'src/client.dart'
    show
        CloudMedia,
        CloudMediaConfig,
        AssetsResource,
        FoldersResource,
        JobsResource,
        UsageResource,
        AssetListParams,
        BulkAction;
export 'src/delivery.dart'
    show
        UrlConfig,
        buildUrl,
        buildSignedUrl,
        buildSrcset,
        buildDeliveryPath,
        withWidth,
        normalizeCategory,
        normalizeSrcsetWidths,
        deliverySignaturePayload,
        signDeliveryPayload,
        categoryUrlSegments,
        defaultSrcsetWidths;
export 'src/errors.dart';
export 'src/http_transport.dart' show Sleeper, Clock, apiBaseFor, encodeQuery;
export 'src/mime.dart' show guessMimeType;
export 'src/models.dart' hide asJsonMap;
export 'src/signing.dart'
    show
        formValue,
        uploadSignaturePayload,
        signUploadParams,
        WebhookSignature,
        parseWebhookSignatureHeader,
        assertValidWebhook,
        verifyWebhookSignature,
        constructWebhookEvent,
        signWebhookPayload,
        webhookSignatureHeader,
        defaultWebhookTolerance;
export 'src/transformation.dart'
    show
        Transformation,
        TransformationOptions,
        buildTransformation,
        transformationOptionKeys,
        transformationOptionAliases;
export 'src/upload_options.dart';
export 'src/upload_source.dart';
export 'src/version.dart';
