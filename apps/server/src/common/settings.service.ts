import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { FEATURE_FLAGS, FeatureFlag, REDIS_KEYS, SYSTEM_SETTING_KEYS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../config/config';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';
import type { Prisma } from '../generated/prisma/client';

export interface MaintenanceSetting {
  enabled: boolean;
  message: string | null;
  allowAdmins: boolean;
}

export interface RegistrationSetting {
  enabled: boolean;
  requireEmailVerification: boolean;
  allowedEmailDomains: string[];
}

export interface FormatsSetting {
  /** Platform-wide allow list of canonical formats; empty = every supported format. */
  allowed: string[];
}

export interface DefaultsSetting {
  storageQuotaBytes: number;
  bandwidthQuotaBytes: number;
  maxFileSizeBytes: number;
  maxProjects: number;
  defaultAccess: 'PUBLIC' | 'SIGNED' | 'PRIVATE';
  duplicatePolicy: 'ALLOW' | 'REJECT' | 'REUSE';
  trashRetentionDays: number;
  derivativeRetentionDays: number;
  apiRateLimitPerMinute: number;
  authRateLimitPerMinute: number;
  transformRateLimitPerMinute: number;
}

/** Stored form of the email setting; the password is AES-GCM encrypted and never returned. */
export interface EmailSettingStored {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string | null;
  passwordEncrypted?: string | null;
  from?: string;
}

export interface BackupSetting {
  enabled: boolean;
  /** 5-field cron expression evaluated in UTC. */
  schedule: string;
  retentionDays: number;
  kind: 'DATABASE' | 'ASSETS' | 'FULL';
  destination: 'local' | 's3';
}

/** Internal capacity allocation in bytes. */
export interface StorageAllocationSetting {
  originalsCapBytes: number;
  derivedCapBytes: number;
  tempCapBytes: number;
  reservedFreeBytes: number;
  warningPercent: number;
  criticalPercent: number;
}

const GIB = 1024 ** 3;

/**
 * Runtime system configuration editable from the super-admin panel, stored in SystemSetting and
 * cached briefly in memory. Changes are broadcast so every process refreshes its cache.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private cache = new Map<string, { value: unknown; at: number }>();
  private static readonly TTL_MS = 10_000;
  private readonly listeners = new Map<string, (() => void)[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.redis.subscribe(REDIS_KEYS.invalidate, (message) => {
      if (!message.startsWith('settings:')) return;
      const key = message.slice('settings:'.length);
      this.cache.delete(key);
      for (const listener of this.listeners.get(key) ?? []) listener();
    });
  }

  /** Runs `listener` in every process when the setting changes. */
  onChange(key: string, listener: () => void): void {
    this.listeners.set(key, [...(this.listeners.get(key) ?? []), listener]);
  }

  async get<T>(key: string, fallback: T): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < SettingsService.TTL_MS) return hit.value as T;
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    const value = row ? ({ ...(fallback as object), ...(row.value as object) } as T) : fallback;
    this.cache.set(key, { value, at: Date.now() });
    return value;
  }

  async row(key: string) {
    return this.prisma.systemSetting.findUnique({ where: { key } });
  }

  async set(key: string, value: unknown, userId?: string): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue, updatedById: userId },
      update: { value: value as Prisma.InputJsonValue, updatedById: userId },
    });
    this.cache.delete(key);
    await this.redis.client.publish(REDIS_KEYS.invalidate, `settings:${key}`);
  }

  maintenance(): Promise<MaintenanceSetting> {
    return this.get(SYSTEM_SETTING_KEYS.maintenance, { enabled: false, message: 'Scheduled maintenance in progress.', allowAdmins: true });
  }

  registration(): Promise<RegistrationSetting> {
    return this.get(SYSTEM_SETTING_KEYS.registration, { enabled: this.config.ALLOW_REGISTRATION, requireEmailVerification: this.config.REQUIRE_EMAIL_VERIFICATION, allowedEmailDomains: [] as string[] });
  }

  async features(): Promise<Record<FeatureFlag, boolean>> {
    const defaults = Object.fromEntries(FEATURE_FLAGS.map((f) => [f, f === 'ai' ? this.config.AI_ENABLED : true])) as Record<FeatureFlag, boolean>;
    defaults.registration = this.config.ALLOW_REGISTRATION;
    return this.get(SYSTEM_SETTING_KEYS.features, defaults);
  }

  async isEnabled(flag: FeatureFlag): Promise<boolean> {
    return (await this.features())[flag] !== false;
  }

  defaults(): Promise<DefaultsSetting> {
    return this.get(SYSTEM_SETTING_KEYS.defaults, {
      storageQuotaBytes: 50 * GIB,
      bandwidthQuotaBytes: 0,
      maxFileSizeBytes: Math.min(this.config.MAX_UPLOAD_BYTES, 2 * GIB),
      maxProjects: 20,
      defaultAccess: 'PRIVATE',
      duplicatePolicy: 'ALLOW',
      trashRetentionDays: 30,
      derivativeRetentionDays: 90,
      apiRateLimitPerMinute: 1200,
      authRateLimitPerMinute: 30,
      transformRateLimitPerMinute: 120,
    } as DefaultsSetting);
  }

  formats(): Promise<FormatsSetting> {
    return this.get(SYSTEM_SETTING_KEYS.formats, { allowed: [] as string[] });
  }

  /** Canonical formats blocked platform-wide (derived from the allow list). */
  async disabledFormats(): Promise<string[]> {
    const { allowed } = await this.formats();
    if (!allowed.length) return [];
    const { FORMATS } = await import('@cloudmedia/shared');
    return FORMATS.map((f) => f.format).filter((f) => !allowed.includes(f));
  }

  email(): Promise<EmailSettingStored> {
    return this.get<EmailSettingStored>(SYSTEM_SETTING_KEYS.email, {});
  }

  backup(): Promise<BackupSetting> {
    return this.get<BackupSetting>(SYSTEM_SETTING_KEYS.backup, {
      enabled: true,
      schedule: '0 3 * * *',
      retentionDays: this.config.BACKUP_RETENTION_DAYS,
      kind: 'FULL',
      destination: this.config.BACKUP_S3_BUCKET ? 's3' : 'local',
    });
  }

  storageAllocation(): Promise<StorageAllocationSetting> {
    return this.get<StorageAllocationSetting>(SYSTEM_SETTING_KEYS.storage, {
      originalsCapBytes: this.config.STORAGE_ORIGINALS_CAP_GB * GIB,
      derivedCapBytes: this.config.STORAGE_DERIVED_CAP_GB * GIB,
      tempCapBytes: this.config.STORAGE_TEMP_CAP_GB * GIB,
      reservedFreeBytes: this.config.STORAGE_RESERVED_FREE_GB * GIB,
      warningPercent: this.config.DISK_WARNING_PERCENT,
      criticalPercent: this.config.DISK_CRITICAL_PERCENT,
    });
  }
}
