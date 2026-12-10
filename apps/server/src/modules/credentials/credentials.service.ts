import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { API_KEY_SCOPES, ApiKeyDto, ApiKeyScope, ApiKeyWithSecretDto, DEFAULT_API_KEY_SCOPES, Paginated, uploadSignaturePayload } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SecretBox, hmacSha256, randomToken, safeEqual, sha256 } from '../../common/crypto';
import { normalizeCidr } from '../../common/net';
import { AccessService } from '../access/access.service';
import { ApiKeyAuthService } from './api-key-auth.service';
import { TokenService } from '../auth/token.service';
import type { Principal, UploadTokenPrincipal } from '../auth/principal';
import type { ApiKey } from '../../generated/prisma/client';

export interface ApiKeyInput {
  name?: string;
  scopes?: string[];
  allowedIps?: string[];
  rateLimitPerMinute?: number | null;
  expiresAt?: string | null;
}

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

function generatePublicKey(): string {
  const bytes = randomBytes(20);
  return 'cm' + [...bytes].map((b) => ALPHANUM[b % ALPHANUM.length]).join('');
}

function toDto(key: ApiKey): ApiKeyDto {
  return {
    id: key.id,
    name: key.name,
    apiKey: key.apiKey,
    secretLast4: key.secretLast4,
    scopes: key.scopes as ApiKeyScope[],
    allowedIps: key.allowedIps,
    rateLimitPerMinute: key.rateLimitPerMinute,
    expiresAt: key.expiresAt?.toISOString() ?? null,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: key.lastUsedIp,
    revokedAt: key.revokedAt?.toISOString() ?? null,
    rotatedAt: key.rotatedAt?.toISOString() ?? null,
    previousSecretExpiresAt: key.previousSecretExpiresAt?.toISOString() ?? null,
    createdAt: key.createdAt.toISOString(),
  };
}

/**
 * API credential lifecycle. Secrets are returned exactly once (create/rotate); afterwards only
 * the last four characters are shown. Secrets are stored hashed (authentication) and encrypted
 * (HMAC verification of signed uploads).
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly secretBox: SecretBox,
    private readonly apiKeyAuth: ApiKeyAuthService,
    private readonly tokens: TokenService,
  ) {}

  private validate(input: ApiKeyInput) {
    const data: { name?: string; scopes?: string[]; allowedIps?: string[]; rateLimitPerMinute?: number | null; expiresAt?: Date | null } = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 80) throw new BadRequestException('Key name must be 1-80 characters');
      data.name = name;
    }
    if (input.scopes !== undefined) {
      const scopes = [...new Set(input.scopes)];
      const invalid = scopes.filter((s) => !(API_KEY_SCOPES as readonly string[]).includes(s));
      if (invalid.length) throw new BadRequestException(`Unknown scopes: ${invalid.join(', ')}`);
      if (scopes.length === 0) throw new BadRequestException('At least one scope is required');
      data.scopes = scopes;
    }
    if (input.allowedIps !== undefined) {
      const ips = input.allowedIps.map((ip) => {
        const normalized = normalizeCidr(ip);
        if (!normalized) throw new BadRequestException(`Invalid IP or CIDR: ${ip}`);
        return normalized;
      });
      if (ips.length > 100) throw new BadRequestException('At most 100 IP rules');
      data.allowedIps = [...new Set(ips)];
    }
    if (input.rateLimitPerMinute !== undefined) {
      if (input.rateLimitPerMinute !== null && (input.rateLimitPerMinute < 1 || input.rateLimitPerMinute > 100_000)) throw new BadRequestException('rateLimitPerMinute must be 1-100000');
      data.rateLimitPerMinute = input.rateLimitPerMinute;
    }
    if (input.expiresAt !== undefined) {
      if (input.expiresAt === null) data.expiresAt = null;
      else {
        const date = new Date(input.expiresAt);
        if (Number.isNaN(date.getTime()) || date <= new Date()) throw new BadRequestException('expiresAt must be a future date');
        data.expiresAt = date;
      }
    }
    return data;
  }

  async list(principal: Principal, projectId: string): Promise<ApiKeyDto[]> {
    await this.access.project(principal, projectId, 'keys:read');
    const keys = await this.prisma.apiKey.findMany({ where: { projectId }, orderBy: [{ revokedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }] });
    return keys.map(toDto);
  }

  async create(principal: Principal, projectId: string, input: ApiKeyInput): Promise<ApiKeyWithSecretDto> {
    const { project } = await this.access.project(principal, projectId, 'keys:manage');
    const data = this.validate({ ...input, name: input.name ?? 'API key', scopes: input.scopes ?? [...DEFAULT_API_KEY_SCOPES] });
    const active = await this.prisma.apiKey.count({ where: { projectId, revokedAt: null } });
    if (active >= 50) throw new BadRequestException('A project can have at most 50 active API keys');
    const secret = randomToken(32);
    const key = await this.prisma.apiKey.create({
      data: {
        projectId,
        name: data.name!,
        apiKey: generatePublicKey(),
        secretHash: sha256(secret),
        secretEncrypted: this.secretBox.encrypt(secret),
        secretLast4: secret.slice(-4),
        scopes: data.scopes!,
        allowedIps: data.allowedIps ?? [],
        rateLimitPerMinute: data.rateLimitPerMinute ?? null,
        expiresAt: data.expiresAt ?? null,
        createdById: principal.kind === 'user' ? principal.userId : null,
      },
    });
    await this.audit.record({ category: 'SECURITY', action: 'api_key.created', organizationId: project.organizationId, projectId, targetType: 'api_key', targetId: key.id, metadata: { name: key.name, scopes: key.scopes } });
    return { ...toDto(key), apiSecret: secret };
  }

  private async owned(principal: Principal, id: string, permission: 'keys:read' | 'keys:manage') {
    const key = await this.prisma.apiKey.findUnique({ where: { id } });
    if (!key) throw new NotFoundException('API key not found');
    const { project } = await this.access.project(principal, key.projectId, permission);
    return { key, project };
  }

  async update(principal: Principal, id: string, input: ApiKeyInput): Promise<ApiKeyDto> {
    const { key, project } = await this.owned(principal, id, 'keys:manage');
    if (key.revokedAt) throw new BadRequestException('Revoked keys cannot be changed');
    const updated = await this.prisma.apiKey.update({ where: { id }, data: this.validate(input) });
    await this.apiKeyAuth.invalidate(key.apiKey);
    await this.audit.record({ category: 'SECURITY', action: 'api_key.updated', organizationId: project.organizationId, projectId: key.projectId, targetType: 'api_key', targetId: id, metadata: { fields: Object.keys(input) } });
    return toDto(updated);
  }

  /** Issues a new secret; the previous one keeps working for `graceHours` (0 = immediately invalid). */
  async rotate(principal: Principal, id: string, graceHours = 24): Promise<ApiKeyWithSecretDto> {
    const { key, project } = await this.owned(principal, id, 'keys:manage');
    if (key.revokedAt) throw new BadRequestException('Revoked keys cannot be rotated');
    if (graceHours < 0 || graceHours > 168) throw new BadRequestException('graceHours must be 0-168');
    const secret = randomToken(32);
    const updated = await this.prisma.apiKey.update({
      where: { id },
      data: {
        secretHash: sha256(secret),
        secretEncrypted: this.secretBox.encrypt(secret),
        secretLast4: secret.slice(-4),
        previousSecretHash: graceHours > 0 ? key.secretHash : null,
        previousSecretEncrypted: graceHours > 0 ? key.secretEncrypted : null,
        previousSecretExpiresAt: graceHours > 0 ? new Date(Date.now() + graceHours * 3_600_000) : null,
        rotatedAt: new Date(),
      },
    });
    await this.apiKeyAuth.invalidate(key.apiKey);
    await this.audit.record({ category: 'SECURITY', action: 'api_key.rotated', organizationId: project.organizationId, projectId: key.projectId, targetType: 'api_key', targetId: id, metadata: { graceHours } });
    return { ...toDto(updated), apiSecret: secret };
  }

  async revoke(principal: Principal, id: string): Promise<void> {
    const { key, project } = await this.owned(principal, id, 'keys:manage');
    if (!key.revokedAt) {
      await this.prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date(), previousSecretHash: null, previousSecretEncrypted: null } });
    }
    await this.apiKeyAuth.invalidate(key.apiKey);
    await this.audit.record({ category: 'SECURITY', action: 'api_key.revoked', organizationId: project.organizationId, projectId: key.projectId, targetType: 'api_key', targetId: id });
  }

  async logs(principal: Principal, projectId: string, query: { apiKeyId?: string; status?: 'success' | 'error'; page: number; pageSize: number }): Promise<Paginated<Record<string, unknown>>> {
    await this.access.project(principal, projectId, 'keys:read');
    const where = {
      projectId,
      ...(query.apiKeyId ? { apiKeyId: query.apiKeyId } : {}),
      ...(query.status === 'error' ? { statusCode: { gte: 400 } } : query.status === 'success' ? { statusCode: { lt: 400 } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.apiRequestLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.apiRequestLog.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, id: r.id.toString(), createdAt: r.createdAt.toISOString() })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Signed uploads
  // ---------------------------------------------------------------------------------------------

  /** Mints a short-lived upload token for browsers (POST /upload/presigned). */
  async createUploadToken(principal: Principal, projectId: string, constraints: UploadTokenPrincipal['constraints'], ttlSeconds: number) {
    const { project } = await this.access.project(principal, projectId, 'upload');
    if (ttlSeconds < 30 || ttlSeconds > 3600) throw new BadRequestException('expiresIn must be 30-3600 seconds');
    const issuedBy = principal.kind === 'user' ? { userId: principal.userId } : principal.kind === 'apiKey' ? { apiKeyId: principal.apiKeyId } : principal.issuedBy;
    const token = this.tokens.signUpload({ projectId, organizationId: project.organizationId, issuedBy, constraints }, ttlSeconds);
    return { token, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(), header: 'X-Upload-Token', projectId };
  }

  /**
   * Verifies a Cloudinary-style signed upload: `signature = hex(HMAC-SHA256(api_secret, payload))`
   * where payload is the sorted `key=value` string of all params (excluding file, api_key,
   * signature) and must include a `timestamp` within ±10 minutes.
   */
  async verifySignedUpload(apiKey: string, params: Record<string, string>, signature: string): Promise<UploadTokenPrincipal> {
    const key = await this.prisma.apiKey.findUnique({ where: { apiKey }, include: { project: { select: { organizationId: true, deletedAt: true, suspendedAt: true } } } });
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt < new Date()) || key.project.deletedAt) throw new UnauthorizedException('Invalid upload signature');
    if (!key.scopes.includes('upload')) throw new UnauthorizedException('API key is missing the "upload" scope');
    const timestamp = Number(params.timestamp);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 600) throw new UnauthorizedException('Upload signature timestamp is missing or expired');
    const payload = uploadSignaturePayload(params);
    const secrets = [this.secretBox.decrypt(key.secretEncrypted)];
    if (key.previousSecretEncrypted && key.previousSecretExpiresAt && key.previousSecretExpiresAt > new Date()) secrets.push(this.secretBox.decrypt(key.previousSecretEncrypted));
    const valid = secrets.some((secret) => safeEqual(hmacSha256(secret, payload).toString('hex'), signature.toLowerCase()));
    if (!valid) throw new UnauthorizedException('Invalid upload signature');
    // Signatures are single-use within their validity window.
    return {
      kind: 'uploadToken',
      projectId: key.projectId,
      organizationId: key.project.organizationId,
      issuedBy: { apiKeyId: key.id },
      constraints: {
        folder: params.folder,
        publicId: params.public_id ?? params.publicId,
        access: (params.access?.toUpperCase() as UploadTokenPrincipal['constraints']['access']) || undefined,
        tags: params.tags ? params.tags.split(',') : undefined,
        preset: params.upload_preset ?? params.uploadPreset,
      },
    };
  }
}
