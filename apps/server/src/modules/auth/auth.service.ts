import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { AuthTokens, MfaChallenge, UserDto } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { RateLimiterService } from '../../common/rate-limiter';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { SecretBox, randomToken, sha256 } from '../../common/crypto';
import { describeUserAgent } from '../../common/user-agent';
import { MailService } from '../notifications/mail.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { TokenService } from './token.service';
import { assertPasswordStrength, burnPasswordCheck, hashPassword, verifyPassword } from './passwords';
import { verifyTotp } from './totp';
import type { User } from '../../generated/prisma/client';

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
  deviceId?: string;
}

export interface IssuedSession extends AuthTokens {
  refreshToken: string;
  refreshExpiresAt: Date;
  deviceId: string;
}

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const LOCK_THRESHOLD = 5;

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    platformRole: user.platformRole,
    emailVerified: !!user.emailVerifiedAt,
    twoFactorEnabled: !!user.twoFactorEnabledAt,
    suspended: !!user.suspendedAt,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function normalizeEmail(email: unknown): string {
  if (typeof email !== 'string') throw new BadRequestException('A valid email address is required');
  const value = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(value) || value.length > 254) throw new BadRequestException('A valid email address is required');
  return value;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiterService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly organizations: OrganizationsService,
    private readonly secretBox: SecretBox,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Registration & verification
  // ---------------------------------------------------------------------------------------------

  async register(input: { email: string; password: string; name?: string }, client: ClientInfo): Promise<{ user: UserDto; requiresEmailVerification: boolean; session?: IssuedSession }> {
    const [features, registration] = await Promise.all([this.settings.features(), this.settings.registration()]);
    if (!this.config.ALLOW_REGISTRATION || !features.registration || !registration.enabled) throw new ForbiddenException('Registration is disabled');
    const { authRateLimitPerMinute } = await this.settings.defaults();
    await this.enforce('register-ip', client.ip ?? 'unknown', Math.max(10, authRateLimitPerMinute), 3600, 'Too many registrations from this address. Try again later.');
    const email = normalizeEmail(input.email);
    const domain = email.split('@')[1]!;
    if (registration.allowedEmailDomains.length && !registration.allowedEmailDomains.map((d) => d.toLowerCase()).includes(domain)) {
      throw new ForbiddenException('Registration is restricted to approved email domains');
    }
    assertPasswordStrength(input.password, email);
    const name = input.name?.trim().slice(0, 120) || email.split('@')[0]!;

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new HttpException('An account with this email already exists', HttpStatus.CONFLICT);

    const requireVerification = registration.requireEmailVerification;
    const user = await this.prisma.user.create({
      data: { email, name, passwordHash: await hashPassword(input.password), emailVerifiedAt: requireVerification ? null : new Date(), passwordChangedAt: new Date() },
    });
    await this.organizations.createPersonalOrganization(user);
    await this.audit.record({ category: 'AUTH', action: 'user.registered', targetType: 'user', targetId: user.id, actorEmail: email });

    if (requireVerification) {
      await this.sendVerification(user);
      return { user: toUserDto(user), requiresEmailVerification: true };
    }
    const session = await this.issueSession(user, client, false);
    return { user: toUserDto(user), requiresEmailVerification: false, session };
  }

  private async sendVerification(user: User): Promise<void> {
    const token = await this.createToken(user.id, 'EMAIL_VERIFY', 24 * 3600);
    await this.mail.send(user.email, { template: 'verify-email', vars: { name: user.name ?? user.email, link: this.mail.link('/verify-email', { token }) } });
  }

  async resendVerification(emailInput: string, client: ClientInfo): Promise<void> {
    const email = normalizeEmail(emailInput);
    await this.enforce('verify-resend-ip', client.ip ?? 'unknown', 10, 3600);
    const allowed = await this.limiter.consume('verify-resend-email', email, 3, 3600);
    if (!allowed.allowed) return;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) await this.sendVerification(user);
  }

  async verifyEmail(token: string): Promise<UserDto> {
    const record = await this.consumeToken(token, 'EMAIL_VERIFY');
    const user = await this.prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } });
    await this.audit.record({ category: 'AUTH', action: 'user.email_verified', targetType: 'user', targetId: user.id, actorEmail: user.email });
    return toUserDto(user);
  }

  // ---------------------------------------------------------------------------------------------
  // Login, MFA, refresh, logout
  // ---------------------------------------------------------------------------------------------

  async login(input: { email: string; password: string }, client: ClientInfo): Promise<MfaChallenge | IssuedSession> {
    const ip = client.ip ?? 'unknown';
    const { authRateLimitPerMinute } = await this.settings.defaults();
    await this.enforce('login-ip', ip, authRateLimitPerMinute * 15, 900, 'Too many sign-in attempts. Try again in a few minutes.');
    let email: string;
    try {
      email = normalizeEmail(input.email);
    } catch {
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.enforce('login-email', email, 10, 900, 'Too many sign-in attempts for this account. Try again in a few minutes.');
    if (typeof input.password !== 'string' || input.password.length > 256) throw new UnauthorizedException('Invalid email or password');

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await burnPasswordCheck(input.password);
      await this.loginEvent(null, email, false, 'unknown_account', client);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.loginEvent(user.id, email, false, 'locked', client);
      throw new HttpException(`Account temporarily locked after repeated failures. Try again after ${user.lockedUntil.toISOString()}.`, 423);
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      const failures = user.failedLoginCount + 1;
      const lockedUntil = failures >= LOCK_THRESHOLD ? new Date(Date.now() + Math.min(24 * 3600_000, 15 * 60_000 * 2 ** (failures - LOCK_THRESHOLD))) : null;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: failures, lockedUntil } });
      await this.loginEvent(user.id, email, false, 'invalid_password', client);
      if (lockedUntil) {
        await this.audit.record({ category: 'SECURITY', action: 'user.locked', targetType: 'user', targetId: user.id, actorEmail: email, metadata: { failures, lockedUntil } });
      }
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.suspendedAt) {
      await this.loginEvent(user.id, email, false, 'suspended', client);
      throw new ForbiddenException('This account is suspended. Contact your administrator.');
    }
    if (!user.emailVerifiedAt) {
      await this.loginEvent(user.id, email, false, 'email_not_verified', client);
      throw new HttpException({ message: 'Verify your email address before signing in', details: { code: 'EMAIL_NOT_VERIFIED' } }, HttpStatus.FORBIDDEN);
    }
    if (user.twoFactorEnabledAt && user.twoFactorSecret) {
      await this.loginEvent(user.id, email, true, 'mfa_challenge', client);
      return { mfaRequired: true, mfaToken: this.tokens.signMfa(user.id, client.deviceId) };
    }
    await this.loginEvent(user.id, email, true, 'ok', client);
    return this.issueSession(user, client, false);
  }

  async verifyMfa(input: { mfaToken: string; code?: string; recoveryCode?: string }, client: ClientInfo): Promise<IssuedSession> {
    const { userId } = this.tokens.verifyMfa(input.mfaToken);
    await this.enforce('mfa-user', userId, 10, 900, 'Too many verification attempts. Sign in again later.');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.twoFactorSecret || user.suspendedAt) throw new UnauthorizedException('Invalid two-factor challenge');

    let ok = false;
    if (input.code) {
      ok = await this.checkTotp(user, input.code);
    } else if (input.recoveryCode) {
      const codeHash = sha256(input.recoveryCode.replace(/[\s-]/g, '').toLowerCase());
      const used = await this.prisma.recoveryCode.updateMany({ where: { userId, codeHash, usedAt: null }, data: { usedAt: new Date() } });
      ok = used.count === 1;
      if (ok) await this.audit.record({ category: 'SECURITY', action: 'user.recovery_code_used', targetType: 'user', targetId: userId, actorEmail: user.email });
    }
    if (!ok) {
      await this.loginEvent(user.id, user.email, false, 'mfa_failed', client);
      throw new UnauthorizedException('Invalid verification code');
    }
    await this.loginEvent(user.id, user.email, true, 'ok', client);
    return this.issueSession(user, client, true);
  }

  /** Verifies a TOTP code and records its counter so the same code cannot be replayed. */
  async checkTotp(user: User, code: string): Promise<boolean> {
    if (!user.twoFactorSecret) return false;
    const secret = this.secretBox.decrypt(user.twoFactorSecret);
    const counter = verifyTotp(secret, code.trim());
    if (counter === null) return false;
    const key = `cm:totp:last:${user.id}`;
    const last = Number((await this.redis.client.get(key)) ?? -1);
    if (counter <= last) return false;
    await this.redis.client.set(key, String(counter), 'EX', 120);
    return true;
  }

  async refresh(refreshToken: string | undefined, client: ClientInfo): Promise<IssuedSession> {
    if (!refreshToken) throw new UnauthorizedException('Not signed in');
    const tokenHash = sha256(refreshToken);
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: tokenHash }, include: { user: true } });
    if (!session) {
      // A rotated-out token being presented again means it was stolen: kill the whole session.
      const reused = await this.prisma.session.findFirst({ where: { previousTokenHash: tokenHash, revokedAt: null } });
      if (reused) {
        await this.revokeSession(reused.id, 'refresh_token_reuse');
        await this.audit.record({ category: 'SECURITY', action: 'session.token_reuse_detected', targetType: 'session', targetId: reused.id, metadata: { userId: reused.userId } });
      }
      throw new UnauthorizedException('Session expired');
    }
    if (session.revokedAt || session.expiresAt < new Date() || session.user.suspendedAt) throw new UnauthorizedException('Session expired');

    const next = randomToken(32);
    const expiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const updated = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: tokenHash },
      data: { refreshTokenHash: sha256(next), previousTokenHash: tokenHash, lastUsedAt: new Date(), expiresAt, ip: client.ip, userAgent: client.userAgent?.slice(0, 512) },
    });
    if (updated.count !== 1) throw new UnauthorizedException('Session expired');
    return {
      ...this.accessFor(session.user, session.id, session.mfaVerified),
      refreshToken: next,
      refreshExpiresAt: expiresAt,
      deviceId: session.deviceId ?? client.deviceId ?? randomToken(16),
    };
  }

  async logout(refreshToken: string | undefined, sessionId?: string): Promise<void> {
    if (sessionId) {
      await this.revokeSession(sessionId, 'logout');
      return;
    }
    if (!refreshToken) return;
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (session) await this.revokeSession(session.id, 'logout');
  }

  async revokeSession(sessionId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
    await this.redis.client.del(`cm:session:${sessionId}`);
  }

  async revokeAllSessions(userId: string, reason: string, exceptSessionId?: string): Promise<number> {
    const sessions = await this.prisma.session.findMany({ where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) }, select: { id: true } });
    if (sessions.length === 0) return 0;
    await this.prisma.session.updateMany({ where: { id: { in: sessions.map((s) => s.id) } }, data: { revokedAt: new Date(), revokedReason: reason } });
    await this.redis.client.del(...sessions.map((s) => `cm:session:${s.id}`));
    return sessions.length;
  }

  /**
   * Validates that an access token's session is still live. Cached for 30 seconds; revocation
   * deletes the cache entry so sign-out and suspension take effect immediately.
   */
  async isSessionActive(sessionId: string, userId: string): Promise<boolean> {
    const key = `cm:session:${sessionId}`;
    const cached = await this.redis.client.get(key);
    if (cached) return cached === userId;
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { suspendedAt: true } } } });
    const active = !!session && session.userId === userId && !session.revokedAt && session.expiresAt > new Date() && !session.user.suspendedAt;
    if (active) await this.redis.client.set(key, userId, 'EX', 30);
    return active;
  }

  // ---------------------------------------------------------------------------------------------
  // Password reset
  // ---------------------------------------------------------------------------------------------

  async forgotPassword(emailInput: string, client: ClientInfo): Promise<void> {
    await this.enforce('forgot-ip', client.ip ?? 'unknown', 10, 3600);
    let email: string;
    try {
      email = normalizeEmail(emailInput);
    } catch {
      return;
    }
    if (!(await this.limiter.consume('forgot-email', email, 3, 3600)).allowed) return;
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.suspendedAt) return;
    const token = await this.createToken(user.id, 'PASSWORD_RESET', 3600);
    await this.mail.send(user.email, { template: 'reset-password', vars: { name: user.name ?? user.email, link: this.mail.link('/reset-password', { token }) } });
    await this.audit.record({ category: 'AUTH', action: 'user.password_reset_requested', targetType: 'user', targetId: user.id, actorEmail: user.email });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const record = await this.consumeToken(token, 'PASSWORD_RESET');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: record.userId } });
    assertPasswordStrength(password, user.email);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
    });
    await this.revokeAllSessions(user.id, 'password_reset');
    await this.mail.send(user.email, { template: 'password-changed', vars: { name: user.name ?? user.email } });
    await this.audit.record({ category: 'SECURITY', action: 'user.password_reset', targetType: 'user', targetId: user.id, actorEmail: user.email });
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------------

  async issueSession(user: User, client: ClientInfo, mfaVerified: boolean): Promise<IssuedSession> {
    const refreshToken = randomToken(32);
    const deviceId = client.deviceId && /^[A-Za-z0-9_-]{16,64}$/.test(client.deviceId) ? client.deviceId : randomToken(16);
    const refreshExpiresAt = new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const knownDevice = await this.prisma.session.count({ where: { userId: user.id, deviceId } });
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: sha256(refreshToken),
        deviceId,
        deviceName: describeUserAgent(client.userAgent),
        userAgent: client.userAgent?.slice(0, 512),
        ip: client.ip,
        mfaVerified,
        expiresAt: refreshExpiresAt,
      },
    });
    const updated = await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginIp: client.ip, failedLoginCount: 0, lockedUntil: null } });
    if (knownDevice === 0) {
      await this.prisma.notification.create({
        data: { userId: user.id, type: 'security.new_device', severity: 'info', title: 'New sign-in', body: `${describeUserAgent(client.userAgent)} from ${client.ip ?? 'an unknown address'}`, link: '/settings/security' },
      });
    }
    await this.audit.record({
      category: 'AUTH',
      action: 'user.login',
      targetType: 'session',
      targetId: session.id,
      actorEmail: user.email,
      principal: { kind: 'user', userId: user.id, email: user.email, sessionId: session.id, platformRole: user.platformRole, mfaVerified },
    });
    return { ...this.accessFor(updated, session.id, mfaVerified), refreshToken, refreshExpiresAt, deviceId };
  }

  private accessFor(user: User, sessionId: string, mfaVerified: boolean): AuthTokens {
    return {
      accessToken: this.tokens.signAccess({ sub: user.id, sid: sessionId, role: user.platformRole, email: user.email, mfa: mfaVerified }),
      expiresIn: this.tokens.accessTtlSeconds,
      user: toUserDto(user),
    };
  }

  async createToken(userId: string, type: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'EMAIL_CHANGE', ttlSeconds: number, data?: Record<string, string>): Promise<string> {
    const token = randomToken(32);
    // Only one live token of each type per user.
    await this.prisma.verificationToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } });
    await this.prisma.verificationToken.create({ data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlSeconds * 1000), data } });
    return token;
  }

  async consumeToken(token: string, type: 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'EMAIL_CHANGE') {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw new BadRequestException('Invalid or expired link');
    const record = await this.prisma.verificationToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) throw new BadRequestException('Invalid or expired link');
    const claimed = await this.prisma.verificationToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw new BadRequestException('Invalid or expired link');
    return record;
  }

  private async loginEvent(userId: string | null, email: string, success: boolean, reason: string, client: ClientInfo): Promise<void> {
    await this.prisma.loginEvent
      .create({ data: { userId, email, success, reason, ip: client.ip, userAgent: client.userAgent?.slice(0, 512) } })
      .catch((e: Error) => this.logger.warn(`login event: ${e.message}`));
    if (!success) {
      await this.audit.record({ category: 'SECURITY', action: 'user.login_failed', targetType: 'user', targetId: userId ?? undefined, actorEmail: email, metadata: { reason } });
    }
  }

  private async enforce(bucket: string, key: string, limit: number, windowSeconds: number, message = 'Too many requests. Try again later.'): Promise<void> {
    const result = await this.limiter.consume(bucket, key, limit, windowSeconds);
    if (!result.allowed) throw new HttpException({ message, details: { retryAfterSeconds: result.resetSeconds } }, HttpStatus.TOO_MANY_REQUESTS);
  }
}
