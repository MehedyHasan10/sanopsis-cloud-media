/** Cross-process constants: queue names, webhook events, Redis keys, system defaults. */

export const API_PREFIX = '/api/v1';

export const QUEUES = {
  scan: 'scan',
  image: 'image',
  video: 'video',
  audio: 'audio',
  document: 'document',
  ai: 'ai',
  webhook: 'webhook',
  email: 'email',
  maintenance: 'maintenance',
  export: 'export',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export const QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES);

/** Processing job types (ProcessingJob.type), grouped by the queue that executes them. */
export const JOB_TYPES = {
  scan: ['scan'],
  image: ['image.process', 'image.eager'],
  video: ['video.process', 'video.transcode', 'video.hls', 'video.thumbnails', 'video.extract_audio'],
  audio: ['audio.process', 'audio.convert'],
  document: ['document.process', 'document.compress', 'document.pages', 'document.convert'],
  ai: ['ai.analyze', 'ai.remove_background'],
  export: ['export.zip', 'export.report'],
  maintenance: ['maintenance.rollup', 'maintenance.cleanup', 'maintenance.storage', 'maintenance.backup', 'maintenance.restore'],
} as const;

export const WEBHOOK_EVENTS = [
  'asset.uploaded',
  'asset.processed',
  'asset.updated',
  'asset.deleted',
  'asset.restored',
  'asset.purged',
  'asset.published',
  'asset.unpublished',
  'asset.quarantined',
  'job.completed',
  'job.failed',
  'quota.warning',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** UUID used as projectId for platform-wide UsageDaily rows. */
export const PLATFORM_SCOPE_ID = '00000000-0000-0000-0000-000000000000';

export const REDIS_KEYS = {
  /** Pub/sub channel for cache invalidation messages. */
  invalidate: 'cm:invalidate',
  /** Capped stream of warn/error log records for the admin "System logs" view. */
  logStream: 'cm:logs',
  /** Hash of live usage counters: cm:usage:{projectId}:{yyyy-mm-dd}. */
  usage: (projectId: string, day: string) => `cm:usage:${projectId}:${day}`,
  /** Sorted set of usage keys awaiting rollup. */
  usageDirty: 'cm:usage:dirty',
  /** Per-asset daily counters: cm:astat:{assetId}:{yyyy-mm-dd}. */
  assetStat: (assetId: string, day: string) => `cm:astat:${assetId}:${day}`,
  assetStatDirty: 'cm:astat:dirty',
  /** Monthly bandwidth counter per project: cm:bw:{projectId}:{yyyy-mm}. */
  bandwidth: (projectId: string, month: string) => `cm:bw:${projectId}:${month}`,
  /** Cached system settings snapshot. */
  settings: 'cm:settings',
  /** Worker heartbeats: hash workerId -> JSON. */
  workers: 'cm:workers',
} as const;

export const SYSTEM_SETTING_KEYS = {
  maintenance: 'maintenance',
  registration: 'registration',
  features: 'features',
  email: 'email',
  formats: 'formats',
  defaults: 'defaults',
  storage: 'storage',
  backup: 'backup',
} as const;

export const FEATURE_FLAGS = [
  'uploads',
  'transformations',
  'video_processing',
  'document_processing',
  'ai',
  'webhooks',
  'public_delivery',
  'registration',
] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

export const PAGE_SIZES = [12, 24, 48, 96] as const;
export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 200;

export const VIDEO_RENDITIONS = [
  { name: '360p', height: 360, videoBitrate: 800_000, audioBitrate: 96_000 },
  { name: '480p', height: 480, videoBitrate: 1_400_000, audioBitrate: 128_000 },
  { name: '720p', height: 720, videoBitrate: 2_800_000, audioBitrate: 128_000 },
  { name: '1080p', height: 1080, videoBitrate: 5_000_000, audioBitrate: 192_000 },
  { name: '2160p', height: 2160, videoBitrate: 16_000_000, audioBitrate: 192_000 },
] as const;
export type RenditionName = (typeof VIDEO_RENDITIONS)[number]['name'];
