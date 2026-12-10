import { Inject, Injectable } from '@nestjs/common';
import { deliverySignaturePayload } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { deriveKey, hmacSha256, safeEqual } from '../../common/crypto';

/**
 * Delivery URL signatures. Platform-issued links are signed with a per-project key derived from
 * the master key and the project's signingKeyVersion (bumping the version revokes them all).
 * Developer-issued links are signed with an API secret and carry `key=<api_key>`.
 */
@Injectable()
export class SigningService {
  private readonly root: Buffer;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.root = deriveKey(config.MASTER_KEY, 'delivery-signing');
  }

  private projectKey(projectId: string, version: number): Buffer {
    return hmacSha256(this.root, `${projectId}:${version}`);
  }

  signPlatform(projectId: string, version: number, path: string, expiresAt: number): string {
    return hmacSha256(this.projectKey(projectId, version), deliverySignaturePayload(path, expiresAt)).toString('base64url');
  }

  verifyPlatform(projectId: string, version: number, path: string, expiresAt: number, signature: string): boolean {
    return safeEqual(this.signPlatform(projectId, version, path, expiresAt), signature);
  }

  static signWithSecret(secret: string, apiKey: string, path: string, expiresAt: number): string {
    return hmacSha256(secret, deliverySignaturePayload(path, expiresAt, apiKey)).toString('base64url');
  }

  /** Appends exp/sig to a delivery URL. Expiry is rounded up so URLs stay cacheable for a while. */
  signUrl(projectId: string, version: number, url: string, ttlSeconds: number, roundTo = 300): string {
    const parsed = new URL(url);
    const expiresAt = Math.ceil((Date.now() / 1000 + ttlSeconds) / roundTo) * roundTo;
    parsed.searchParams.set('exp', String(expiresAt));
    parsed.searchParams.set('sig', this.signPlatform(projectId, version, parsed.pathname, expiresAt));
    return parsed.toString();
  }
}
