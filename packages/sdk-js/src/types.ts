/**
 * Public REST response shapes (the JSON contract of /api/v1).
 *
 * Copied from packages/shared/src/api-types.ts so the published SDK has no dependency on the
 * private shared package. Keep in sync when the API contract changes.
 */

export type AssetCategory = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'ARCHIVE';
export type AssetAccess = 'PUBLIC' | 'SIGNED' | 'PRIVATE';
export type AssetStatus = 'UPLOADING' | 'SCANNING' | 'READY' | 'QUARANTINED' | 'FAILED';
export type JobStatus = 'QUEUED' | 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  requestId?: string;
  details?: unknown;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface FolderDto {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  assetCount: number;
  childCount: number;
  createdAt: string;
}

export interface AssetDto {
  id: string;
  projectId: string;
  publicId: string;
  filename: string;
  originalFilename: string;
  format: string;
  extension: string;
  mime: string;
  category: AssetCategory;
  size: number;
  sha256: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  pages: number | null;
  frameRate: number | null;
  bitrate: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean | null;
  metadata: Record<string, unknown>;
  status: AssetStatus;
  access: AssetAccess;
  version: number;
  tags: string[];
  aiTags: string[];
  title: string | null;
  description: string | null;
  altText: string | null;
  ocrText: string | null;
  moderationStatus: string | null;
  folderId: string | null;
  folderPath: string | null;
  blurhash: string | null;
  dominantColor: string | null;
  favorite: boolean;
  /** Permanent public URL (PUBLIC + READY only). */
  url: string | null;
  /** Small preview URL (signed when the asset is not public). */
  thumbnailUrl: string | null;
  uploadedBy: { id: string; email: string; name: string | null } | null;
  publishedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetVersionDto {
  id: string;
  version: number;
  filename: string;
  size: number;
  sha256: string;
  mime: string;
  format: string;
  width: number | null;
  height: number | null;
  comment: string | null;
  current: boolean;
  createdAt: string;
}

export interface ShareLinkDto {
  id: string;
  url: string;
  tokenPrefix: string;
  expiresAt: string | null;
  maxDownloads: number | null;
  downloadCount: number;
  passwordProtected: boolean;
  allowDownload: boolean;
  revokedAt: string | null;
  createdAt: string;
}

export interface JobDto {
  id: string;
  projectId: string | null;
  assetId: string | null;
  type: string;
  queue: string;
  status: JobStatus;
  progress: number;
  params: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface UploadSessionDto {
  id: string;
  assetId: string;
  filename: string;
  size: number;
  partSize: number;
  totalParts: number;
  /** Part numbers (1-based) already stored by the server: the resume point. */
  uploadedParts: number[];
  status: 'ACTIVE' | 'COMPLETED' | 'ABORTED' | 'EXPIRED';
  expiresAt: string;
}

export interface UploadPartResult {
  partNumber: number;
  etag: string;
  size: number;
}

/** Response of `POST /upload/presigned`. */
export interface UploadTokenResponse {
  token: string;
  expiresAt: string;
  /** Absolute URL the browser should POST the multipart form to (falls back to `${apiUrl}/api/v1/upload`). */
  uploadUrl?: string;
  /** Header that carries the token, normally `X-Upload-Token`. */
  header?: string;
  projectId?: string;
}

export interface BulkUploadResult {
  filename: string;
  asset?: AssetDto;
  error?: { statusCode?: number; message: string; requestId?: string } | string;
}

export interface BulkActionResult {
  succeeded: string[];
  failed: Array<{ id: string; error?: string; message?: string } | string>;
}

export interface SignedUrlResponse {
  url: string;
  expiresAt: string;
}

export interface TransformResult {
  url: string;
  size: number;
  width: number | null;
  height: number | null;
  format: string;
  cached: boolean;
}

export interface EmbedDto {
  url: string;
  html: string;
  markdown: string;
  srcset: string;
}

/** `GET /usage`: storage / bandwidth / quota / category totals. The exact shape is server-defined. */
export type UsageDto = Record<string, unknown>;

/** Payload of a webhook delivery (`POST` JSON body). */
export interface WebhookEvent<T = Record<string, unknown>> {
  id: string;
  event: string;
  createdAt: string;
  projectId: string;
  data: T;
}
