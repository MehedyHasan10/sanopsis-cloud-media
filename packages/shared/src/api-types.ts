/**
 * REST response shapes (the JSON contract of /api/v1). The server's DTO mappers return these;
 * the web app and SDKs consume them. Dates are ISO-8601 strings; byte counts are numbers.
 */

import type { AssetCategory } from './formats';
import type { OrgRole, Permission, ApiKeyScope } from './permissions';

export type PlatformRole = 'USER' | 'SUPER_ADMIN';
export type AssetAccess = 'PUBLIC' | 'SIGNED' | 'PRIVATE';
export type AssetStatus = 'UPLOADING' | 'SCANNING' | 'READY' | 'QUARANTINED' | 'FAILED';
export type EnvironmentKind = 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION';
export type JobStatus = 'QUEUED' | 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type DuplicatePolicy = 'ALLOW' | 'REJECT' | 'REUSE';

export interface ApiError {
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

export interface UserDto {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  platformRole: PlatformRole;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  suspended: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuthTokens {
  accessToken: string;
  expiresIn: number;
  user: UserDto;
}

export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export type LoginResponse = AuthTokens | MfaChallenge;

export interface SessionDto {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  userAgent: string | null;
  ip: string | null;
  mfaVerified: boolean;
  current: boolean;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

export interface LoginEventDto {
  id: string;
  success: boolean;
  reason: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  role: OrgRole | null;
  permissions: Permission[];
  plan: { code: string; name: string } | null;
  storageQuotaBytes: number;
  bandwidthQuotaBytes: number;
  maxProjects: number;
  projectCount: number;
  memberCount: number;
  suspended: boolean;
  createdAt: string;
}

export interface MemberDto {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: OrgRole;
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
  joinedAt: string;
}

export interface InvitationDto {
  id: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ProjectEnvironmentRef {
  id: string;
  environment: EnvironmentKind;
  cloudName: string;
}

export interface ProjectDto {
  id: string;
  organizationId: string;
  parentId: string | null;
  environment: EnvironmentKind;
  environments: ProjectEnvironmentRef[];
  name: string;
  slug: string;
  cloudName: string;
  description: string | null;
  visibility: 'ORGANIZATION' | 'RESTRICTED';
  storageQuotaBytes: number;
  storageUsedBytes: number;
  bandwidthQuotaBytes: number;
  maxFileSizeBytes: number;
  allowedFormats: string[];
  defaultAccess: AssetAccess;
  duplicatePolicy: DuplicatePolicy;
  strictTransformations: boolean;
  corsOrigins: string[];
  customDomain: string | null;
  customDomainVerified: boolean;
  customDomainToken: string | null;
  cacheMaxAge: number | null;
  trashRetentionDays: number;
  derivativeRetentionDays: number;
  suspended: boolean;
  role: OrgRole | null;
  permissions: Permission[];
  deliveryBaseUrl: string;
  createdAt: string;
}

export interface ProjectMemberDto {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: OrgRole;
  createdAt: string;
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
  /** Small preview URL usable by the dashboard (signed when the asset is not public). */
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

export interface ApiKeyDto {
  id: string;
  name: string;
  apiKey: string;
  secretLast4: string;
  scopes: ApiKeyScope[];
  allowedIps: string[];
  rateLimitPerMinute: number | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  rotatedAt: string | null;
  previousSecretExpiresAt: string | null;
  createdAt: string;
}

export interface ApiKeyWithSecretDto extends ApiKeyDto {
  /** Shown exactly once, at creation or rotation. */
  apiSecret: string;
}

export interface UploadPresetDto {
  id: string;
  name: string;
  unsigned: boolean;
  folder: string | null;
  publicIdPrefix: string | null;
  access: AssetAccess | null;
  tags: string[];
  allowedFormats: string[];
  maxFileSizeBytes: number | null;
  useFilename: boolean;
  uniqueFilename: boolean;
  overwrite: boolean;
  incomingTransformation: string | null;
  eagerTransformations: string[];
  aiTagging: boolean;
  moderation: boolean;
  createdAt: string;
}

export interface NamedTransformationDto {
  id: string;
  name: string;
  transformation: string;
  description: string | null;
  createdAt: string;
}

export interface WebhookDto {
  id: string;
  name: string | null;
  url: string;
  events: string[];
  active: boolean;
  consecutiveFailures: number;
  lastDeliveryAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
}

export interface WebhookDeliveryDto {
  id: string;
  event: string;
  success: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number | null;
  attempt: number;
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
  uploadedParts: number[];
  status: 'ACTIVE' | 'COMPLETED' | 'ABORTED' | 'EXPIRED';
  expiresAt: string;
}

export interface UsageSeriesPoint {
  date: string;
  uploads: number;
  uploadBytes: number;
  failedUploads: number;
  requests: number;
  bandwidthBytes: number;
  cacheHits: number;
  cacheMisses: number;
  transformations: number;
  downloads: number;
  failedRequests: number;
  apiRequests: number;
  apiErrors: number;
  processingJobs: number;
  failedJobs: number;
  processingMs: number;
  storageBytes: number | null;
}

export interface AuditLogDto {
  id: string;
  category: 'AUTH' | 'SECURITY' | 'DATA' | 'ADMIN' | 'SYSTEM';
  action: string;
  organizationId: string | null;
  projectId: string | null;
  actor: { userId: string | null; apiKeyId: string | null; email: string | null };
  targetType: string | null;
  targetId: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}
