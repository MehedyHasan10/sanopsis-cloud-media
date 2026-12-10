import { Injectable } from '@nestjs/common';
import { REDIS_KEYS } from '@cloudmedia/shared';
import { RedisService } from './redis.service';

export type UsageField =
  | 'uploads'
  | 'uploadBytes'
  | 'failedUploads'
  | 'requests'
  | 'bandwidthBytes'
  | 'cacheHits'
  | 'cacheMisses'
  | 'transformations'
  | 'downloads'
  | 'failedRequests'
  | 'apiRequests'
  | 'apiErrors'
  | 'processingJobs'
  | 'failedJobs'
  | 'processingMs';

export const USAGE_FIELDS: readonly UsageField[] = [
  'uploads',
  'uploadBytes',
  'failedUploads',
  'requests',
  'bandwidthBytes',
  'cacheHits',
  'cacheMisses',
  'transformations',
  'downloads',
  'failedRequests',
  'apiRequests',
  'apiErrors',
  'processingJobs',
  'failedJobs',
  'processingMs',
];

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function utcMonth(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

/**
 * Hot-path usage counters. Writers only touch Redis (HINCRBY); the worker's rollup job moves
 * the counters into UsageDaily / AssetStatDaily every minute. Today's live numbers can be read
 * straight from Redis via `today()`.
 */
@Injectable()
export class UsageCounterService {
  constructor(private readonly redis: RedisService) {}

  async increment(projectId: string, fields: Partial<Record<UsageField, number>>, date = new Date()): Promise<void> {
    const day = utcDay(date);
    const key = REDIS_KEYS.usage(projectId, day);
    const pipeline = this.redis.client.pipeline();
    for (const [field, value] of Object.entries(fields)) {
      if (value) pipeline.hincrby(key, field, Math.round(value));
    }
    pipeline.expire(key, 8 * 86_400);
    pipeline.sadd(REDIS_KEYS.usageDirty, key);
    if (fields.bandwidthBytes) {
      const bw = REDIS_KEYS.bandwidth(projectId, utcMonth(date));
      pipeline.incrby(bw, Math.round(fields.bandwidthBytes));
      pipeline.expire(bw, 40 * 86_400);
    }
    await pipeline.exec();
  }

  async incrementAsset(assetId: string, projectId: string, fields: { requests?: number; downloads?: number; bandwidthBytes?: number }, date = new Date()): Promise<void> {
    const key = REDIS_KEYS.assetStat(assetId, utcDay(date));
    const pipeline = this.redis.client.pipeline();
    pipeline.hset(key, 'projectId', projectId);
    for (const [field, value] of Object.entries(fields)) if (value) pipeline.hincrby(key, field, Math.round(value));
    pipeline.expire(key, 8 * 86_400);
    pipeline.sadd(REDIS_KEYS.assetStatDirty, key);
    await pipeline.exec();
  }

  /** Bytes delivered this calendar month (for bandwidth quota enforcement). */
  async monthBandwidth(projectId: string): Promise<number> {
    return Number((await this.redis.client.get(REDIS_KEYS.bandwidth(projectId, utcMonth()))) ?? 0);
  }

  async today(projectIds: string[]): Promise<Record<UsageField, number>> {
    const totals = Object.fromEntries(USAGE_FIELDS.map((f) => [f, 0])) as Record<UsageField, number>;
    if (projectIds.length === 0) return totals;
    const day = utcDay();
    const pipeline = this.redis.client.pipeline();
    for (const id of projectIds) pipeline.hgetall(REDIS_KEYS.usage(id, day));
    const results = (await pipeline.exec()) ?? [];
    for (const [, value] of results) {
      for (const [field, count] of Object.entries((value as Record<string, string>) ?? {})) {
        if (field in totals) totals[field as UsageField] += Number(count);
      }
    }
    return totals;
  }
}
