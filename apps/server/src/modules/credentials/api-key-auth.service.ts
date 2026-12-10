import { ForbiddenException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import type { ApiKeyScope } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { RateLimiterService } from '../../common/rate-limiter';
import { SettingsService } from '../../common/settings.service';
import { safeEqual, sha256 } from '../../common/crypto';
import { ipMatchesAny } from '../../common/net';
import type { ApiKeyPrincipal } from '../auth/principal';

interface CachedKey {
  id: string;
  projectId: string;
  organizationId: string;
  secretHash: string;
  previousSecretHash: string | null;
  previousSecretExpiresAt: number | null;
  scopes: ApiKeyScope[];
  allowedIps: string[];
  rateLimitPerMinute: number | null;
  expiresAt: number | null;
  revoked: boolean;
  projectSuspended: boolean;
  projectRateLimit: number | null;
}

export const DEFAULT_KEY_RATE_LIMIT = 1_200;
const CACHE_TTL_SECONDS = 60;

/** Parses `Basic base64(key:secret)` or `Bearer key:secret`. Returns null for other schemes. */
export function parseApiKeyHeader(header: string): { apiKey: string; secret: string } | null {
  const [scheme, value] = header.split(' ', 2);
  if (!scheme || !value) return null;
  let decoded: string;
  if (scheme.toLowerCase() === 'basic') {
    decoded = Buffer.from(value, 'base64').toString('utf8');
  } else if (scheme.toLowerCase() === 'bearer' && value.includes(':')) {
    decoded = value;
  } else {
    return null;
  }
  const i = decoded.indexOf(':');
  if (i <= 0) return null;
  return { apiKey: decoded.slice(0, i), secret: decoded.slice(i + 1) };
}

/**
 * Authenticates project API credentials. Key metadata is cached in Redis for a minute and the
 * cache entry is deleted on revoke/rotate/update, so changes apply immediately.
 */
@Injectable()
export class ApiKeyAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiterService,
    private readonly settings: SettingsService,
  ) {}

  static cacheKey(apiKey: string): string {
    return `cm:apikey:${apiKey}`;
  }

  async invalidate(apiKey: string): Promise<void> {
    await this.redis.client.del(ApiKeyAuthService.cacheKey(apiKey));
  }

  private async load(apiKey: string): Promise<CachedKey | null> {
    const cacheKey = ApiKeyAuthService.cacheKey(apiKey);
    const cached = await this.redis.client.get(cacheKey);
    if (cached) return cached === 'null' ? null : (JSON.parse(cached) as CachedKey);
    const row = await this.prisma.apiKey.findUnique({
      where: { apiKey },
      include: { project: { select: { organizationId: true, suspendedAt: true, deletedAt: true, settings: true, organization: { select: { suspendedAt: true } } } } },
    });
    const value: CachedKey | null = row
      ? {
          id: row.id,
          projectId: row.projectId,
          organizationId: row.project.organizationId,
          secretHash: row.secretHash,
          previousSecretHash: row.previousSecretHash,
          previousSecretExpiresAt: row.previousSecretExpiresAt?.getTime() ?? null,
          scopes: row.scopes as ApiKeyScope[],
          allowedIps: row.allowedIps,
          rateLimitPerMinute: row.rateLimitPerMinute,
          expiresAt: row.expiresAt?.getTime() ?? null,
          revoked: !!row.revokedAt || !!row.project.deletedAt,
          projectSuspended: !!row.project.suspendedAt || !!row.project.organization.suspendedAt,
          projectRateLimit: Number((row.project.settings as { apiRateLimitPerMinute?: number } | null)?.apiRateLimitPerMinute) || null,
        }
      : null;
    await this.redis.client.set(cacheKey, JSON.stringify(value), 'EX', CACHE_TTL_SECONDS);
    return value;
  }

  /**
   * `onIdentified` fires once the key and secret are valid, before IP/rate checks, so requests
   * rejected by those checks are still attributed to the key in the request log.
   */
  async authenticate(apiKey: string, secret: string, ip: string | undefined, onIdentified?: (identity: { apiKeyId: string; projectId: string }) => void): Promise<ApiKeyPrincipal> {
    if (!/^[a-z0-9]{12,40}$/.test(apiKey) || secret.length < 20 || secret.length > 200) throw new UnauthorizedException('Invalid API credentials');
    const key = await this.load(apiKey);
    const presented = sha256(secret);
    const now = Date.now();
    const matches =
      !!key &&
      (safeEqual(presented, key.secretHash) ||
        (!!key.previousSecretHash && !!key.previousSecretExpiresAt && key.previousSecretExpiresAt > now && safeEqual(presented, key.previousSecretHash)));
    if (!key || !matches || key.revoked || (key.expiresAt !== null && key.expiresAt <= now)) {
      throw new UnauthorizedException('Invalid API credentials');
    }
    onIdentified?.({ apiKeyId: key.id, projectId: key.projectId });
    if (key.projectSuspended) throw new ForbiddenException('This project is suspended');
    if (!ipMatchesAny(ip, key.allowedIps)) throw new ForbiddenException('Requests from this IP address are not allowed for this API key');

    const limit = key.rateLimitPerMinute ?? key.projectRateLimit ?? (await this.settings.defaults()).apiRateLimitPerMinute ?? DEFAULT_KEY_RATE_LIMIT;
    const rate = await this.limiter.consume('apikey', key.id, limit, 60);
    if (!rate.allowed) {
      throw new HttpException({ message: 'API key rate limit exceeded', details: { limit, retryAfterSeconds: rate.resetSeconds } }, HttpStatus.TOO_MANY_REQUESTS);
    }
    // Record usage at most once a minute per key to avoid a write per request.
    if (await this.redis.client.set(`cm:apikey:touch:${key.id}`, '1', 'EX', 60, 'NX')) {
      await this.prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date(), lastUsedIp: ip } }).catch(() => undefined);
    }
    return { kind: 'apiKey', apiKeyId: key.id, apiKey, projectId: key.projectId, organizationId: key.organizationId, scopes: key.scopes };
  }
}
