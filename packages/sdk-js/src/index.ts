/**
 * @cloudmedia/sdk — official JavaScript / TypeScript SDK for CloudMedia.
 *
 *   import { CloudMedia } from '@cloudmedia/sdk';
 *   const cm = CloudMedia.fromEnv();             // server-side: CLOUDMEDIA_* env vars
 *   const asset = await cm.upload('./photo.jpg', { folder: 'products', tags: ['shoes'] });
 *   cm.url(asset.publicId, { width: 600, crop: 'fill', format: 'webp' });
 *
 * SECURITY: the API secret is for servers only. Browsers use upload tokens (`createUploadToken`
 * on your backend + `uploadWithToken` / the React `useUpload` hook) and unsigned delivery URLs.
 */

export {
  CloudMedia,
  AssetsResource,
  FoldersResource,
  JobsResource,
  UsageResource,
  DEFAULT_CHUNK_THRESHOLD,
  uploadFields,
} from './client.js';
export type {
  CloudMediaConfig,
  UploadOptions,
  UploadFieldOptions,
  UploadProgress,
  UploadTokenOptions,
  ListAssetsParams,
  UpdateAssetInput,
  ShareOptions,
  BulkAction,
  WaitForJobOptions,
} from './client.js';

export {
  buildTransformation,
  toTransformStep,
  serializeStep,
  serializeTransformation,
  parseColor,
  parseEffect,
  GRAVITIES,
  CROP_MODES,
  EFFECTS,
  FLAGS,
  VIDEO_CODECS,
  AUDIO_CODECS,
} from './transformation.js';
export type { TransformationOptions, TransformationInput, TransformStep, Effect, EffectInput, EffectName, Gravity, CropMode, Flag } from './transformation.js';

export {
  buildUrl,
  buildSignedUrl,
  buildSrcset,
  buildDeliveryPath,
  deliverySignaturePayload,
  normalizeCategory,
  withWidth,
  CATEGORY_URL_SEGMENT,
  DEFAULT_SRCSET_WIDTHS,
} from './delivery.js';
export type { UrlOptions, UrlConfig, SrcsetOptions, ResourceType, DeliveryPathOptions } from './delivery.js';

export {
  signUploadParams,
  signUploadParamsSync,
  uploadSignaturePayload,
  verifyWebhookSignature,
  verifyWebhookSignatureSync,
  assertValidWebhook,
  constructWebhookEvent,
  parseWebhookSignatureHeader,
  signWebhookPayload,
  WEBHOOK_SIGNATURE_HEADER,
  DEFAULT_WEBHOOK_TOLERANCE,
} from './signing.js';
export type { SignedUploadParams, SignableValue, WebhookVerifyOptions, ParsedSignatureHeader } from './signing.js';

export { uploadWithToken } from './browser-upload.js';
export type { TokenUploadOptions } from './browser-upload.js';

export { normalizeUploadInput, guessMimeType } from './upload-input.js';
export type { UploadInput, NormalizedFile } from './upload-input.js';

export {
  CloudMediaError,
  CloudMediaApiError,
  ValidationError,
  AuthenticationError,
  PermissionDeniedError,
  NotFoundError,
  ConflictError,
  PayloadTooLargeError,
  RateLimitError,
  ServerError,
  ConnectionError,
  TimeoutError,
  TransformationError,
  WebhookSignatureError,
  ConfigurationError,
} from './errors.js';

export { SDK_VERSION } from './http.js';

export type * from './types.js';
