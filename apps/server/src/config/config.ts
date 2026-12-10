import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/**
 * Environment configuration, validated once at startup. Every hostname, limit and secret comes
 * from here; nothing is hardcoded. Loads the nearest `.env` walking up from the working
 * directory (monorepo root in development); containers receive variables directly.
 */

function loadEnvFile(): void {
  let dir = process.cwd();
  for (let i = 0; i < 4; i++) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate, quiet: true });
      return;
    }
    dir = dirname(dir);
  }
}

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1' || v === 'yes');
const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));
const url = z.string().url().transform((v) => v.replace(/\/+$/, ''));
const int = (def: number) => z.coerce.number().int().nonnegative().default(def);
const auto = z
  .string()
  .default('auto')
  .transform((v) => (v === 'auto' || v === '' ? 'auto' : Math.max(1, Number.parseInt(v, 10) || 1)));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_NAME: z.string().default('CloudMedia'),

  WEB_URL: url.default('http://localhost:3000'),
  API_URL: url.default('http://localhost:4000'),
  MEDIA_URL: url.default('http://localhost:4100'),
  ADMIN_HOST: optionalString,
  DOCS_HOST: optionalString,
  STATUS_HOST: optionalString,
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: int(0),

  API_PORT: int(4000),
  DELIVERY_PORT: int(4100),
  WORKER_METRICS_PORT: int(4200),
  DELIVERY_GRPC_PORT: int(50051),
  DELIVERY_GRPC_URL: z.string().default('localhost:50051'),
  DELIVERY_INTERNAL_URL: z.string().default('http://localhost:4100'),
  AI_HTTP_URL: z.string().default('http://127.0.0.1:58000'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  MASTER_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'MASTER_KEY must be 64 hex characters (32 bytes)'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  STORAGE_DRIVER: z.enum(['s3', 'filesystem']).default('s3'),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: optionalString,
  S3_SECRET_KEY: optionalString,
  S3_BUCKET: z.string().default('cloudmedia'),
  S3_FORCE_PATH_STYLE: bool.default(true),
  STORAGE_DIR: z.string().default('./storage'),
  STORAGE_MONITOR_PATH: z.string().default('.'),

  STORAGE_ORIGINALS_CAP_GB: z.coerce.number().positive().default(300),
  STORAGE_DERIVED_CAP_GB: z.coerce.number().positive().default(100),
  STORAGE_TEMP_CAP_GB: z.coerce.number().positive().default(20),
  STORAGE_RESERVED_FREE_GB: z.coerce.number().nonnegative().default(50),
  DISK_WARNING_PERCENT: z.coerce.number().min(1).max(100).default(80),
  DISK_CRITICAL_PERCENT: z.coerce.number().min(1).max(100).default(90),

  ACCESS_TOKEN_TTL_SECONDS: int(900),
  REFRESH_TOKEN_TTL_DAYS: int(30),
  ALLOW_REGISTRATION: bool.default(true),
  REQUIRE_EMAIL_VERIFICATION: bool.default(true),
  SEED_ADMIN_EMAIL: optionalString,
  SEED_ADMIN_PASSWORD: optionalString,

  SMTP_HOST: optionalString,
  SMTP_PORT: int(587),
  SMTP_SECURE: bool,
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  MAIL_FROM: z.string().default('CloudMedia <no-reply@localhost>'),

  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5 * 1024 ** 3),
  UPLOAD_SYNC_WAIT_MS: int(30_000),
  TEMP_DIR: optionalString,
  MALWARE_SCAN: z.enum(['enabled', 'disabled']).default('enabled'),
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: int(3310),

  TRANSFORM_CONCURRENCY: auto,
  IMAGE_MAX_INPUT_PIXELS: z.coerce.number().int().positive().default(100_000_000),
  IMAGE_MAX_OUTPUT_DIMENSION: z.coerce.number().int().positive().max(16_384).default(8192),
  IMAGE_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(30),
  PUBLIC_CACHE_MAX_AGE: int(86_400),
  WORKER_QUEUES: z.string().default('all'),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  PDFTOPPM_PATH: z.string().default('pdftoppm'),
  PDFINFO_PATH: z.string().default('pdfinfo'),
  GHOSTSCRIPT_PATH: z.string().default('gs'),
  GOTENBERG_URL: optionalString,
  HLS_MAX_HEIGHT: z.coerce.number().int().min(360).max(2160).default(1080),
  VIDEO_MAX_DURATION_SECONDS: z.coerce.number().int().positive().default(4 * 3600),

  AI_ENABLED: bool,
  AI_GRPC_URL: z.string().default('127.0.0.1:50061'),

  CLOUDFLARE_ZONE_ID: optionalString,
  CLOUDFLARE_API_TOKEN: optionalString,
  PROMETHEUS_URL: optionalString,

  BACKUP_DIR: z.string().default('./backups'),
  BACKUP_S3_ENDPOINT: optionalString,
  BACKUP_S3_REGION: z.string().default('us-east-1'),
  BACKUP_S3_BUCKET: optionalString,
  BACKUP_S3_ACCESS_KEY: optionalString,
  BACKUP_S3_SECRET_KEY: optionalString,
  BACKUP_RETENTION_DAYS: int(14),
});

export type AppConfig = z.infer<typeof schema> & {
  corsOrigins: string[];
  isProduction: boolean;
  tempDir: string;
};

let cached: AppConfig | undefined;

export function loadConfig(): AppConfig {
  if (cached) return cached;
  loadEnvFile();
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.STORAGE_DRIVER === 's3' && (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY)) {
    throw new Error('Invalid configuration: S3_ENDPOINT, S3_ACCESS_KEY and S3_SECRET_KEY are required for STORAGE_DRIVER=s3');
  }
  if (env.NODE_ENV === 'production' && env.MALWARE_SCAN === 'disabled') {
    throw new Error('Invalid configuration: MALWARE_SCAN cannot be disabled in production');
  }
  const corsOrigins = [...new Set([env.WEB_URL, ...env.CORS_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, ''))].filter(Boolean))];
  cached = {
    ...env,
    corsOrigins,
    isProduction: env.NODE_ENV === 'production',
    tempDir: resolve(env.TEMP_DIR ?? join(tmpdir(), 'cloudmedia')),
  };
  return cached;
}

/** For tests: forget the cached configuration so a changed environment is re-read. */
export function resetConfigForTests(): void {
  cached = undefined;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
