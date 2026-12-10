/**
 * Response (and some request) shapes the web app relies on that are NOT yet defined in
 * `packages/shared/src/api-types.ts`. The backend implements these endpoints to exactly these
 * shapes; once stable they can move into @cloudmedia/shared.
 *
 * Conventions follow docs/API.md: dates are ISO-8601 strings, sizes are bytes (numbers),
 * paginated lists use `Paginated<T>` ({ items, total, page, pageSize, totalPages }).
 */

import type {
  AssetAccess,
  AssetCategory,
  AssetDto,
  AssetStatus,
  AuditLogDto,
  DuplicatePolicy,
  EnvironmentKind,
  FeatureFlag,
  JobDto,
  NotificationDto,
  OrgRole,
  Paginated,
  PlatformRole,
  UsageSeriesPoint,
  UserDto,
  WebhookDto,
} from '@cloudmedia/shared';

// =================================================================================================
// Shared building blocks
// =================================================================================================

export type AnalyticsInterval = 'day' | 'week' | 'month' | 'year';

/** Host filesystem usage. `status` is derived from DISK_WARNING_PERCENT / DISK_CRITICAL_PERCENT. */
export interface DiskUsage {
  /** Mount point or monitored path. */
  path: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  /** 0-100 */
  percent: number;
  status: 'ok' | 'warning' | 'critical';
}

/** Capacity allocation (STORAGE_*_CAP_GB) and how much of each budget is used. */
export interface StorageAllocation {
  originalsCapBytes: number;
  originalsUsedBytes: number;
  derivedCapBytes: number;
  derivedUsedBytes: number;
  tempCapBytes: number;
  tempUsedBytes: number;
  reservedFreeBytes: number;
  /** Disk capacity the allocation was validated against (null when unknown). */
  diskTotalBytes: number | null;
}

export interface CategoryBreakdown {
  category: AssetCategory;
  count: number;
  bytes: number;
}

/** Same shape as GET /api/v1/health. */
export interface HealthReport {
  status: 'ok' | 'degraded' | 'down';
  version: string;
  uptimeSeconds: number;
  checks: Record<string, { status: 'up' | 'down' | 'disabled'; latencyMs?: number | null; message?: string | null }>;
}

// =================================================================================================
// GET /dashboard/overview?organizationId=&projectId=&from=&to=
//   organizationId defaults to every organization the user belongs to; projectId narrows to one
//   project. from/to are ISO dates (inclusive days, default: last 30 days).
// =================================================================================================

export interface DashboardOverview {
  scope: { organizationId: string | null; projectId: string | null; from: string; to: string };
  totals: {
    /** Distinct members across the organizations in scope (platform users for super admins without organizationId). */
    users: number;
    organizations: number;
    projects: number;
    /** Non-deleted assets. */
    assets: number;
    images: number;
    videos: number;
    documents: number;
    audio: number;
    archives: number;
    /** Assets in the recycle bin. */
    trashedAssets: number;
  };
  storage: {
    usedBytes: number;
    /** Sum of quotas in scope; 0 = unlimited. */
    quotaBytes: number;
    /** quota - used (null when unlimited). */
    availableBytes: number | null;
    /** Host disk capacity / free space (null when the caller may not see host data). */
    diskCapacityBytes: number | null;
    diskFreeBytes: number | null;
  };
  /** Delivery bandwidth within [from, to]. */
  bandwidthBytes: number;
  /** Bandwidth in the current calendar month vs monthly quota (0 = unlimited). */
  bandwidthMonth: { usedBytes: number; quotaBytes: number };
  /** API requests (API keys + dashboard) today (UTC). */
  apiRequestsToday: number;
  /** Uploads within [from, to]. */
  uploads: { successful: number; failed: number; bytes: number };
  /** ProcessingJob counts by status (current, not range-bound). */
  jobs: { queued: number; active: number; completed: number; failed: number; cancelled: number };
  /** Derivatives generated (cache misses rendered) within [from, to]. */
  transformations: number;
  /** Distinct canonical transformations accessed within [from, to]. */
  activeTransformations: number;
  /** Cache hit ratio 0..1 within [from, to] (null when no delivery traffic). */
  cacheHitRatio: number | null;
  /** One point per day in [from, to]. */
  series: UsageSeriesPoint[];
  categories: CategoryBreakdown[];
  /** Latest audit events in scope (max 10). */
  recentActivity: AuditLogDto[];
  /** Latest uploads in scope (max 8). */
  recentUploads: AssetDto[];
}

// =================================================================================================
// GET /usage?projectId=   (or ?organizationId= for every project of the organization)
// =================================================================================================

export interface ProjectUsageRow {
  projectId: string;
  name: string;
  cloudName: string;
  environment: EnvironmentKind;
  parentId: string | null;
  assetCount: number;
  storageUsedBytes: number;
  /** 0 = unlimited */
  storageQuotaBytes: number;
  /** Current calendar month. */
  bandwidthUsedBytes: number;
  /** 0 = unlimited */
  bandwidthQuotaBytes: number;
}

export interface UsageSummary {
  projectId: string | null;
  organizationId: string | null;
  storage: { usedBytes: number; quotaBytes: number; availableBytes: number | null; percent: number | null };
  bandwidth: { periodStart: string; periodEnd: string; usedBytes: number; quotaBytes: number; percent: number | null };
  assets: { total: number; trashed: number; trashedBytes: number; byCategory: CategoryBreakdown[] };
  /** Generated renditions (transform cache, thumbnails, HLS, pages...). */
  derivatives: { count: number; bytes: number };
  /** Non-current versions kept for history. */
  versions: { count: number; bytes: number };
  /** One row per project in scope (a single row for ?projectId=). */
  projects: ProjectUsageRow[];
  /** Host disk (null unless the caller is an org OWNER/ADMIN or super admin). */
  disk: DiskUsage | null;
  allocation: StorageAllocation | null;
}

// =================================================================================================
// Analytics
// =================================================================================================

/**
 * GET /analytics/timeseries?projectId|organizationId&from&to&interval=day|week|month|year
 * One point per bucket (bucket start date in `date`), zero-filled.
 */
export interface AnalyticsTimeseries {
  interval: AnalyticsInterval;
  from: string;
  to: string;
  points: UsageSeriesPoint[];
  totals: Omit<UsageSeriesPoint, 'date' | 'storageBytes'> & {
    /** Latest known storage size in the range. */
    storageBytes: number | null;
    /** cacheHits / (cacheHits + cacheMisses), null when no traffic. */
    cacheHitRatio: number | null;
    /** processingMs / processingJobs, null when no jobs. */
    avgProcessingMs: number | null;
  };
}

/** GET /analytics/top-assets?projectId|organizationId&from&to&metric=requests|bandwidth|downloads&limit=10 → TopAssetRow[] */
export interface TopAssetRow {
  assetId: string;
  projectId: string;
  publicId: string;
  filename: string;
  category: AssetCategory;
  format: string;
  thumbnailUrl: string | null;
  requests: number;
  bandwidthBytes: number;
  downloads: number;
}

/** GET /analytics/top-projects?organizationId&from&to&metric=requests|bandwidth|uploads|storage&limit=10 → TopProjectRow[] */
export interface TopProjectRow {
  projectId: string;
  name: string;
  cloudName: string;
  environment: EnvironmentKind;
  requests: number;
  bandwidthBytes: number;
  uploads: number;
  storageBytes: number;
}

/** GET /analytics/formats?projectId|organizationId → FormatDistributionRow[] (non-deleted assets) */
export interface FormatDistributionRow {
  format: string;
  category: AssetCategory;
  count: number;
  bytes: number;
}

/** GET /analytics/export?format=csv|xlsx|pdf&projectId|organizationId&from&to&interval → file download (Content-Disposition). */
export type AnalyticsExportFormat = 'csv' | 'xlsx' | 'pdf';

// =================================================================================================
// System (GET /system/status is public; GET /system/metrics requires a session)
// =================================================================================================

export type ComponentStatus = 'operational' | 'degraded' | 'outage' | 'maintenance' | 'disabled';

/** GET /system/status (public, no auth) */
export interface SystemStatus {
  status: 'operational' | 'degraded' | 'partial_outage' | 'major_outage' | 'maintenance';
  updatedAt: string;
  version: string;
  maintenance: { enabled: boolean; message: string | null };
  /** e.g. api, delivery, workers, database, cache, storage, scanner, ai, office */
  components: Array<{
    id: string;
    name: string;
    description: string | null;
    status: ComponentStatus;
    latencyMs: number | null;
    message: string | null;
  }>;
  /** Feature availability for the UI (AI tools, video/document processing...). */
  capabilities: {
    uploads: boolean;
    transformations: boolean;
    videoProcessing: boolean;
    documentProcessing: boolean;
    officeConversion: boolean;
    malwareScanning: boolean;
    ai: boolean;
    /** AI operations currently available when ai is true. */
    aiOperations: AiOperation[];
    registration: boolean;
    publicDelivery: boolean;
  };
}

/** GET /system/metrics (session). Host data is null for users who may not see it. */
export interface SystemMetrics {
  collectedAt: string;
  host: {
    hostname: string;
    platform: string;
    uptimeSeconds: number;
    /** usagePercent and network are null until the first host probe has completed. */
    cpu: { cores: number; model: string; usagePercent: number | null; loadAverage: [number, number, number] };
    memory: { totalBytes: number; usedBytes: number; freeBytes: number; percent: number };
    disks: DiskUsage[];
    network: { rxBytesPerSec: number; txBytesPerSec: number; rxTotalBytes: number; txTotalBytes: number } | null;
  } | null;
  processes: Array<{
    name: string;
    role: 'api' | 'delivery' | 'worker' | 'ai' | 'web';
    instance: string;
    status: 'up' | 'down';
    uptimeSeconds: number | null;
    cpuPercent: number | null;
    memoryRssBytes: number | null;
    lastSeenAt: string | null;
  }>;
  /** Users with an active (non-expired, non-revoked) session. */
  signedInUsers: number;
  queues: { waiting: number; active: number; delayed: number; failed: number };
  health: HealthReport;
}

// =================================================================================================
// Search  GET /search?q=&organizationId=&limit=8
// =================================================================================================

export interface SearchResults {
  query: string;
  projects: Array<{ id: string; name: string; cloudName: string; organizationId: string; environment: EnvironmentKind; parentId: string | null }>;
  folders: Array<{ id: string; projectId: string; name: string; path: string }>;
  assets: Array<{
    id: string;
    projectId: string;
    publicId: string;
    filename: string;
    category: AssetCategory;
    format: string;
    size: number;
    thumbnailUrl: string | null;
    folderPath: string | null;
  }>;
}

// =================================================================================================
// Notifications
// =================================================================================================

/** GET /notifications?unread=true|false&page&pageSize */
export interface NotificationList extends Paginated<NotificationDto> {
  unreadCount: number;
}

/** POST /notifications/read  body: { ids: string[] } | { all: true } */
export interface NotificationsReadResult {
  updated: number;
  unreadCount: number;
}

// =================================================================================================
// Uploads
// =================================================================================================

/** POST /upload/bulk */
export interface BulkUploadResponse {
  results: Array<{ filename: string; asset?: AssetDto; error?: string }>;
}

/** POST /upload/presigned */
export interface PresignedUpload {
  token: string;
  expiresAt: string;
  uploadUrl: string;
  /** Header name to send the token in (X-Upload-Token). */
  header: string;
}

/** PUT /upload/sessions/:id/parts/:partNumber */
export interface UploadPartResult {
  partNumber: number;
  etag: string;
  size: number;
}

/** Body of POST /upload/sessions */
export interface CreateUploadSessionBody {
  projectId?: string;
  filename: string;
  size: number;
  partSize?: number;
  folder?: string;
  publicId?: string;
  access?: AssetAccess;
  tags?: string;
  title?: string;
  description?: string;
  altText?: string;
  uploadPreset?: string;
}

// =================================================================================================
// Assets
// =================================================================================================

/** POST /assets/:id/transform  body { transformation } */
export interface TransformResult {
  url: string;
  size: number;
  width: number | null;
  height: number | null;
  format: string;
  cached: boolean;
  /** Canonical transformation string actually rendered. */
  transformation?: string;
}

/** POST /assets/:id/signed-url  body { expiresIn?, transformation? } */
export interface SignedUrlResult {
  url: string;
  expiresAt: string;
}

/** GET /assets/:id/embed */
export interface AssetEmbed {
  url: string;
  html: string;
  markdown: string;
  /** Responsive srcset for images, null for other categories. */
  srcset: string | null;
}

/** POST /assets/bulk */
export interface BulkActionResult {
  succeeded: string[];
  failed: Array<{ id: string; error: string }>;
}

export type BulkAction =
  | 'delete'
  | 'restore'
  | 'purge'
  | 'move'
  | 'copy'
  | 'publish'
  | 'unpublish'
  | 'tag'
  | 'untag'
  | 'favorite'
  | 'unfavorite';

/** GET /tags?projectId= → TagCount[] */
export interface TagCount {
  tag: string;
  count: number;
}

/** GET /assets/duplicates?projectId= → DuplicateGroup[] */
export interface DuplicateGroup {
  sha256: string;
  size: number;
  count: number;
  /** Wasted bytes = size * (count - 1). */
  wastedBytes: number;
  assets: AssetDto[];
}

export type DerivativeKind = 'TRANSFORM' | 'THUMBNAIL' | 'POSTER' | 'PREVIEW' | 'PAGE' | 'HLS' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'AI';

/** GET /assets/:id/derivatives → DerivativeDto[] */
export interface DerivativeDto {
  id: string;
  kind: DerivativeKind;
  version: number;
  /** Canonical transformation or profile name. */
  transformation: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  /** Delivery URL (signed when the asset is not public), null when not deliverable. */
  url: string | null;
  hits: number;
  lastAccessedAt: string;
  createdAt: string;
}

/** GET /assets/:id/similar → SimilarAsset[] */
export interface SimilarAsset {
  asset: AssetDto;
  /** Cosine similarity 0..1 */
  score: number;
}

/** POST /assets/:id/share body */
export interface CreateShareLinkBody {
  /** Seconds; omitted = never expires. */
  expiresIn?: number;
  maxDownloads?: number;
  password?: string;
  allowDownload?: boolean;
}

// =================================================================================================
// AI   POST /assets/:id/ai { operations } → JobDto; results land in JobDto.result (AiJobResult)
//      and on the asset (aiTags, title/altText suggestions, ocrText, moderationStatus).
// =================================================================================================

export type AiOperation = 'tag' | 'caption' | 'ocr' | 'moderate' | 'embed' | 'remove_background' | 'quality' | 'detect';

export interface AiLabel {
  label: string;
  confidence: number;
}

export interface AiJobResult {
  tags?: AiLabel[];
  caption?: string;
  ocr?: { text: string; language?: string | null };
  moderation?: { status: 'approved' | 'flagged' | 'rejected'; labels: AiLabel[] };
  quality?: { score: number; sharpness?: number; exposure?: number; noise?: number; issues?: string[] };
  detections?: Array<AiLabel & { box: { x: number; y: number; width: number; height: number } }>;
  /** New asset holding the cut-out PNG. */
  removeBackground?: { assetId: string; publicId: string; url: string | null };
  embed?: { dimensions: number };
  /** Per-operation errors when only some operations failed. */
  errors?: Partial<Record<AiOperation, string>>;
}

// =================================================================================================
// Media processing request bodies (POST /assets/:id/video | /audio | /document → JobDto)
// =================================================================================================

export interface VideoOperationBody {
  operation: 'transcode' | 'hls' | 'thumbnails' | 'extract_audio';
  format?: 'mp4' | 'webm' | 'mov';
  height?: number;
  videoCodec?: 'h264' | 'h265' | 'vp9' | 'av1';
  /** HLS rendition names, e.g. ['360p','720p','1080p'] */
  renditions?: string[];
  /** thumbnails: number of frames */
  count?: number;
  audioFormat?: 'mp3' | 'aac' | 'm4a' | 'ogg' | 'wav' | 'flac';
}

export interface DocumentOperationBody {
  operation: 'compress' | 'pages' | 'convert';
  /** compress: screen | ebook | printer */
  quality?: 'screen' | 'ebook' | 'printer';
  /** pages: page numbers to render */
  pages?: number[];
  /** convert: target format */
  format?: 'pdf' | 'png' | 'jpg';
}

// =================================================================================================
// Account / auth helpers
// =================================================================================================

/** POST /auth/register */
export interface RegisterResponse {
  user: UserDto;
  requiresEmailVerification: boolean;
  accessToken?: string;
  expiresIn?: number;
}

/** GET /account/2fa */
export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesRemaining: number;
}

/** POST /account/2fa/setup */
export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}

/** POST /account/2fa/enable and /account/2fa/recovery-codes */
export interface RecoveryCodes {
  recoveryCodes: string[];
}

/** GET /account/devices → DeviceDto[] */
export interface DeviceDto {
  deviceId: string;
  deviceName: string | null;
  lastIp: string | null;
  lastUsedAt: string;
  firstSeenAt: string;
  activeSessions: number;
  current: boolean;
}

/** POST /account/password */
export interface ChangePasswordResult {
  signedOutSessions: number;
}

/** POST /invitations/preview */
export interface InvitationPreview {
  organization: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
}

// =================================================================================================
// API keys / webhooks / jobs
// =================================================================================================

/** GET /keys/logs → Paginated<ApiRequestLogDto> */
export interface ApiRequestLogDto {
  id: string;
  projectId: string | null;
  apiKeyId: string | null;
  userId: string | null;
  method: string;
  route: string;
  statusCode: number;
  durationMs: number;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

/** POST /webhooks and POST /webhooks/:id/rotate-secret (secret shown once). */
export interface WebhookWithSecretDto extends WebhookDto {
  secret: string;
}

/** GET /jobs?projectId&status&type&assetId&page&pageSize → Paginated<JobDto> */
export type JobList = Paginated<JobDto>;

/** GET /audit-logs?organizationId|projectId&category&action&actorId&from&to&page&pageSize → Paginated<AuditLogDto> */
export type AuditLogList = Paginated<AuditLogDto>;

// =================================================================================================
// Super admin  (/admin/*, platform role SUPER_ADMIN)
// =================================================================================================

/** GET /admin/users?q&platformRole&suspended=true|false&page&pageSize → Paginated<AdminUserDto> */
export interface AdminUserDto extends UserDto {
  suspendedAt: string | null;
  suspendedReason: string | null;
  lockedUntil: string | null;
  lastLoginIp: string | null;
  organizationCount: number;
  activeSessions: number;
}

/** PATCH /admin/users/:id */
export interface AdminUserPatch {
  platformRole?: PlatformRole;
  suspended?: boolean;
  reason?: string;
}

/** GET /admin/organizations?q&suspended&page&pageSize → Paginated<AdminOrganizationDto> */
export interface AdminOrganizationDto {
  id: string;
  name: string;
  slug: string;
  plan: { id: string; code: string; name: string } | null;
  owner: { id: string; email: string; name: string | null } | null;
  memberCount: number;
  projectCount: number;
  storageUsedBytes: number;
  /** Effective quotas (override ?? plan). 0 = unlimited. */
  storageQuotaBytes: number;
  bandwidthQuotaBytes: number;
  maxProjects: number;
  /** Explicit overrides (null = inherit from plan). */
  overrides: { storageQuotaBytes: number | null; bandwidthQuotaBytes: number | null; maxProjects: number | null };
  bandwidthUsedBytesThisMonth: number;
  suspended: boolean;
  suspendedReason: string | null;
  createdAt: string;
}

/** PATCH /admin/organizations/:id (null quota = inherit from plan) */
export interface AdminOrganizationPatch {
  suspended?: boolean;
  reason?: string;
  planId?: string | null;
  storageQuotaBytes?: number | null;
  bandwidthQuotaBytes?: number | null;
  maxProjects?: number | null;
}

/** GET /admin/projects?q&organizationId&suspended&page&pageSize → Paginated<AdminProjectDto> */
export interface AdminProjectDto {
  id: string;
  name: string;
  cloudName: string;
  environment: EnvironmentKind;
  parentId: string | null;
  organization: { id: string; name: string };
  assetCount: number;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  bandwidthQuotaBytes: number;
  bandwidthUsedBytesThisMonth: number;
  maxFileSizeBytes: number;
  /** Default per-key rate limit for the project's API keys (null = platform default). */
  apiRateLimitPerMinute: number | null;
  suspended: boolean;
  suspendedReason: string | null;
  createdAt: string;
}

/** PATCH /admin/projects/:id */
export interface AdminProjectPatch {
  suspended?: boolean;
  reason?: string;
  storageQuotaBytes?: number;
  bandwidthQuotaBytes?: number;
  maxFileSizeBytes?: number;
  apiRateLimitPerMinute?: number | null;
}

/** GET /admin/assets?q&organizationId&projectId&category&status&page&pageSize → Paginated<AdminAssetDto>; DELETE /admin/assets/:id purges. */
export interface AdminAssetDto extends AssetDto {
  project: { id: string; name: string; cloudName: string };
  organization: { id: string; name: string };
}

/** GET /admin/plans → PlanDto[]; POST /admin/plans (PlanInput); PATCH /admin/plans/:id (Partial<PlanInput>); DELETE /admin/plans/:id */
export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  storageQuotaBytes: number;
  /** Per calendar month, 0 = unlimited. */
  bandwidthQuotaBytes: number;
  maxProjects: number;
  maxMembers: number;
  maxFileSizeBytes: number;
  features: Record<string, boolean>;
  priceMonthlyCents: number | null;
  currency: string | null;
  isDefault: boolean;
  active: boolean;
  organizationCount: number;
  createdAt: string;
  updatedAt: string;
}

export type PlanInput = Omit<PlanDto, 'id' | 'organizationCount' | 'createdAt' | 'updatedAt'>;

/** GET /admin/settings/:key → SystemSettingDto<value type>; PUT /admin/settings/:key body { value } → SystemSettingDto */
export interface SystemSettingDto<T> {
  key: SystemSettingKey;
  value: T;
  updatedAt: string | null;
  updatedBy: { id: string; email: string } | null;
}

export type SystemSettingKey = 'maintenance' | 'registration' | 'features' | 'formats' | 'defaults' | 'email' | 'storage' | 'backup';

export interface MaintenanceSetting {
  enabled: boolean;
  message: string | null;
  /** Super admins keep access while enabled. */
  allowAdmins: boolean;
}

export interface RegistrationSetting {
  enabled: boolean;
  requireEmailVerification: boolean;
  /** Empty = any domain. */
  allowedEmailDomains: string[];
}

export type FeaturesSetting = Record<FeatureFlag, boolean>;

export interface FormatsSetting {
  /** Platform-wide allow list of formats (FORMATS[].format); empty = every supported format. */
  allowed: string[];
}

/** Defaults applied to new organizations/projects plus platform API limits. */
export interface DefaultsSetting {
  storageQuotaBytes: number;
  bandwidthQuotaBytes: number;
  maxFileSizeBytes: number;
  maxProjects: number;
  defaultAccess: AssetAccess;
  duplicatePolicy: DuplicatePolicy;
  trashRetentionDays: number;
  derivativeRetentionDays: number;
  /** Default per-API-key rate limit. */
  apiRateLimitPerMinute: number;
  /** Per-IP limit on /auth endpoints. */
  authRateLimitPerMinute: number;
  /** Per-IP limit on uncached transformations at the delivery origin. */
  transformRateLimitPerMinute: number;
}

export interface EmailSetting {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  /** Write-only: send to change, omit to keep. Never returned. */
  password?: string;
  /** True when a password is stored. */
  passwordSet: boolean;
  from: string;
}

export interface StorageSetting {
  originalsCapBytes: number;
  derivedCapBytes: number;
  tempCapBytes: number;
  reservedFreeBytes: number;
  warningPercent: number;
  criticalPercent: number;
}

export interface BackupSetting {
  enabled: boolean;
  /** Cron expression (UTC). */
  schedule: string;
  retentionDays: number;
  kind: BackupKind;
  destination: 'local' | 's3';
}

/** POST /admin/settings/email/test { to } */
export interface EmailTestResult {
  sent: boolean;
  messageId: string | null;
}

/** GET /admin/queues → QueueSummary[]; POST /admin/queues/:name/pause|resume → QueueSummary */
export interface QueueSummary {
  name: string;
  paused: boolean;
  counts: { waiting: number; active: number; completed: number; failed: number; delayed: number; paused: number };
  /** Workers currently consuming the queue. */
  workers: number;
  concurrency: number | null;
}

export type QueueJobState = 'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'paused';

/** GET /admin/queues/:name/jobs?state&page&pageSize → Paginated<QueueJobDto>; POST …/jobs/:id/retry; DELETE …/jobs/:id */
export interface QueueJobDto {
  id: string;
  queue: string;
  name: string;
  state: QueueJobState;
  data: Record<string, unknown>;
  progress: number;
  attemptsMade: number;
  failedReason: string | null;
  stacktrace: string[];
  /** Linked ProcessingJob row, when any. */
  processingJobId: string | null;
  createdAt: string;
  processedAt: string | null;
  finishedAt: string | null;
}

/** GET /admin/workers → WorkerDto[] (from worker heartbeats) */
export interface WorkerDto {
  id: string;
  hostname: string;
  pid: number;
  version: string;
  queues: string[];
  concurrency: Record<string, number>;
  activeJobs: number;
  processedJobs: number;
  failedJobs: number;
  cpuPercent: number | null;
  memoryRssBytes: number | null;
  startedAt: string;
  lastHeartbeatAt: string;
  status: 'online' | 'stale' | 'offline';
}

/** GET /admin/logs/system?level&q&cursor&limit=100 → CursorPage<SystemLogEntry> (Redis stream, newest first) */
export interface SystemLogEntry {
  id: string;
  time: string;
  level: 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  process: string;
  message: string;
  requestId: string | null;
  context: Record<string, unknown>;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * GET /admin/logs/security?q&action&from&to&page&pageSize → Paginated<AuditLogDto> (AUTH + SECURITY categories)
 * GET /admin/logs/audit?category&action&organizationId&q&from&to&page&pageSize → Paginated<AuditLogDto>
 */
export type AdminAuditPage = Paginated<AuditLogDto>;

export type BackupKind = 'DATABASE' | 'ASSETS' | 'FULL';

/** GET /admin/backups?page&pageSize → Paginated<BackupDto>; POST /admin/backups { kind } → BackupDto;
 *  POST /admin/backups/:id/verify → BackupDto; POST /admin/backups/:id/restore { confirm: "<backup id>" } → JobDto */
export interface BackupDto {
  id: string;
  kind: BackupKind;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  trigger: 'manual' | 'scheduled';
  destination: 'local' | 's3';
  location: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  error: string | null;
  createdBy: { id: string; email: string } | null;
  startedAt: string;
  finishedAt: string | null;
  verifiedAt: string | null;
  restoredAt: string | null;
}

/** GET /admin/storage */
export interface AdminStorageReport {
  disks: DiskUsage[];
  allocation: StorageAllocation;
  /** Object storage usage by prefix (originals/, derived/, hls/, previews/, exports/). */
  prefixes: Array<{ prefix: string; objects: number; bytes: number }>;
  totals: { storageUsedBytes: number; storageQuotaBytes: number; bandwidthBytesThisMonth: number; assets: number };
  organizations: Array<{
    organizationId: string;
    name: string;
    storageUsedBytes: number;
    storageQuotaBytes: number;
    bandwidthBytesThisMonth: number;
    bandwidthQuotaBytes: number;
  }>;
}

export type { AssetStatus };
