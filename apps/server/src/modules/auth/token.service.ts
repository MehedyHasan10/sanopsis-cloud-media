import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { deriveKey } from '../../common/crypto';
import type { UploadTokenPrincipal } from './principal';

const ISSUER = 'cloudmedia';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  role: 'USER' | 'SUPER_ADMIN';
  email: string;
  mfa: boolean;
}

/**
 * Issues and verifies the platform's JWTs. Each token type uses its own audience and its own
 * key so a token minted for one purpose can never be replayed for another.
 */
@Injectable()
export class TokenService {
  private readonly accessKey: string;
  private readonly mfaKey: Buffer;
  private readonly uploadKey: Buffer;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.accessKey = config.JWT_SECRET;
    this.mfaKey = deriveKey(config.MASTER_KEY, 'mfa-token');
    this.uploadKey = deriveKey(config.MASTER_KEY, 'upload-token');
  }

  get accessTtlSeconds(): number {
    return this.config.ACCESS_TOKEN_TTL_SECONDS;
  }

  signAccess(claims: AccessTokenClaims): string {
    return jwt.sign(claims, this.accessKey, { algorithm: 'HS256', issuer: ISSUER, audience: 'api', expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS });
  }

  verifyAccess(token: string): AccessTokenClaims {
    try {
      const payload = jwt.verify(token, this.accessKey, { algorithms: ['HS256'], issuer: ISSUER, audience: 'api' });
      if (typeof payload === 'string' || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') throw new Error('bad claims');
      return payload as unknown as AccessTokenClaims;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  signMfa(userId: string, deviceId: string | undefined): string {
    return jwt.sign({ sub: userId, dev: deviceId ?? null }, this.mfaKey, { algorithm: 'HS256', issuer: ISSUER, audience: 'mfa', expiresIn: 300 });
  }

  verifyMfa(token: string): { userId: string; deviceId?: string } {
    try {
      const payload = jwt.verify(token, this.mfaKey, { algorithms: ['HS256'], issuer: ISSUER, audience: 'mfa' });
      if (typeof payload === 'string' || typeof payload.sub !== 'string') throw new Error('bad claims');
      return { userId: payload.sub, deviceId: typeof payload.dev === 'string' ? payload.dev : undefined };
    } catch {
      throw new UnauthorizedException('The two-factor challenge expired. Sign in again.');
    }
  }

  signUpload(principal: Omit<UploadTokenPrincipal, 'kind'>, ttlSeconds: number): string {
    return jwt.sign(
      { pid: principal.projectId, oid: principal.organizationId, by: principal.issuedBy, c: principal.constraints },
      this.uploadKey,
      { algorithm: 'HS256', issuer: ISSUER, audience: 'upload', expiresIn: ttlSeconds },
    );
  }

  verifyUpload(token: string): UploadTokenPrincipal {
    try {
      const p = jwt.verify(token, this.uploadKey, { algorithms: ['HS256'], issuer: ISSUER, audience: 'upload' });
      if (typeof p === 'string' || typeof p.pid !== 'string') throw new Error('bad claims');
      return { kind: 'uploadToken', projectId: p.pid, organizationId: p.oid, issuedBy: p.by ?? {}, constraints: p.c ?? {} };
    } catch {
      throw new UnauthorizedException('Invalid or expired upload token');
    }
  }
}
