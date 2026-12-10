import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets. */
  resetSeconds: number;
}

// Fixed-window counter executed atomically. KEYS[1]=key, ARGV[1]=window seconds, ARGV[2]=cost.
const SCRIPT = `
local current = redis.call('INCRBY', KEYS[1], ARGV[2])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

/**
 * Redis-backed rate limiter shared by all processes and instances. Used for login brute-force
 * protection, API key limits, per-IP API limits and uncached transformation limits.
 */
@Injectable()
export class RateLimiterService {
  constructor(private readonly redis: RedisService) {}

  async consume(bucket: string, key: string, limit: number, windowSeconds: number, cost = 1): Promise<RateLimitResult> {
    const redisKey = `cm:rl:${bucket}:${key}`;
    const [count, ttl] = (await this.redis.client.eval(SCRIPT, 1, redisKey, String(windowSeconds), String(cost))) as [number, number];
    return { allowed: count <= limit, limit, remaining: Math.max(0, limit - count), resetSeconds: Math.max(0, ttl) };
  }

  async peek(bucket: string, key: string): Promise<number> {
    return Number((await this.redis.client.get(`cm:rl:${bucket}:${key}`)) ?? 0);
  }

  async reset(bucket: string, key: string): Promise<void> {
    await this.redis.client.del(`cm:rl:${bucket}:${key}`);
  }
}
