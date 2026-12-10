import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import QRCode from 'qrcode';
import type { LoginEventDto, Paginated, SessionDto, UserDto } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { AuditService } from '../../common/audit.service';
import { SecretBox, randomToken, sha256 } from '../../common/crypto';
import { AuthService, normalizeEmail, toUserDto } from '../auth/auth.service';
import { assertPasswordStrength, hashPassword, verifyPassword } from '../auth/passwords';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../auth/totp';
import { MailService } from '../notifications/mail.service';
import type { UserPrincipal } from '../auth/principal';

function recoveryCode(): string {
  const raw = randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(10, '0').slice(0, 10);
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/** Self-service account management: profile, credentials, sessions, devices, 2FA. */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async user(principal: UserPrincipal) {
    const user = await this.prisma.user.findUnique({ where: { id: principal.userId } });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async me(principal: UserPrincipal): Promise<UserDto> {
    return toUserDto(await this.user(principal));
  }

  async updateProfile(principal: UserPrincipal, input: { name?: string; avatarUrl?: string | null }): Promise<UserDto> {
    const data: { name?: string; avatarUrl?: string | null } = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 120) throw new BadRequestException('Name must be 1-120 characters');
      data.name = name;
    }
    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl !== null && !/^https:\/\/[^\s"'<>]{4,2000}$/.test(input.avatarUrl)) throw new BadRequestException('Avatar URL must be an https URL');
      data.avatarUrl = input.avatarUrl;
    }
    const user = await this.prisma.user.update({ where: { id: principal.userId }, data });
    await this.audit.record({ category: 'DATA', action: 'user.profile_updated', targetType: 'user', targetId: user.id });
    return toUserDto(user);
  }

  async changePassword(principal: UserPrincipal, currentPassword: string, newPassword: string): Promise<{ signedOutSessions: number }> {
    const user = await this.user(principal);
    if (!(await verifyPassword(user.passwordHash, currentPassword))) throw new UnauthorizedException('Current password is incorrect');
    assertPasswordStrength(newPassword, user.email);
    if (await verifyPassword(user.passwordHash, newPassword)) throw new BadRequestException('Choose a password different from the current one');
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() } });
    const signedOutSessions = await this.auth.revokeAllSessions(user.id, 'password_changed', principal.sessionId);
    await this.mail.send(user.email, { template: 'password-changed', vars: { name: user.name ?? user.email } });
    await this.audit.record({ category: 'SECURITY', action: 'user.password_changed', targetType: 'user', targetId: user.id });
    return { signedOutSessions };
  }

  async requestEmailChange(principal: UserPrincipal, newEmailInput: string, password: string): Promise<void> {
    const user = await this.user(principal);
    if (!(await verifyPassword(user.passwordHash, password))) throw new UnauthorizedException('Password is incorrect');
    const email = normalizeEmail(newEmailInput);
    if (email === user.email) throw new BadRequestException('This is already your email address');
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('This email address is already in use');
    const token = await this.auth.createToken(user.id, 'EMAIL_CHANGE', 24 * 3600, { email });
    await this.mail.send(email, { template: 'confirm-email-change', vars: { name: user.name ?? user.email, link: this.mail.link('/confirm-email', { token }) } });
  }

  async confirmEmailChange(token: string): Promise<UserDto> {
    const record = await this.auth.consumeToken(token, 'EMAIL_CHANGE');
    const email = (record.data as { email?: string } | null)?.email;
    if (!email) throw new BadRequestException('Invalid or expired link');
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('This email address is already in use');
    const user = await this.prisma.user.update({ where: { id: record.userId }, data: { email, emailVerifiedAt: new Date() } });
    await this.audit.record({ category: 'SECURITY', action: 'user.email_changed', targetType: 'user', targetId: user.id, metadata: { email } });
    return toUserDto(user);
  }

  // ---------------------------------------------------------------------------------------------
  // Sessions, devices, login history
  // ---------------------------------------------------------------------------------------------

  async sessions(principal: UserPrincipal): Promise<SessionDto[]> {
    const rows = await this.prisma.session.findMany({ where: { userId: principal.userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: 'desc' } });
    return rows.map((s) => ({
      id: s.id,
      deviceId: s.deviceId,
      deviceName: s.deviceName,
      userAgent: s.userAgent,
      ip: s.ip,
      mfaVerified: s.mfaVerified,
      current: s.id === principal.sessionId,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
    }));
  }

  /** Sessions grouped by device cookie: one row per browser/device the user signed in from. */
  async devices(principal: UserPrincipal) {
    const sessions = await this.prisma.session.findMany({ where: { userId: principal.userId }, orderBy: { lastUsedAt: 'desc' }, take: 500 });
    const devices = new Map<string, { deviceId: string; deviceName: string | null; lastIp: string | null; lastUsedAt: string; firstSeenAt: string; activeSessions: number; current: boolean }>();
    for (const s of sessions) {
      const id = s.deviceId ?? s.id;
      const active = !s.revokedAt && s.expiresAt > new Date();
      const existing = devices.get(id);
      if (!existing) {
        devices.set(id, { deviceId: id, deviceName: s.deviceName, lastIp: s.ip, lastUsedAt: s.lastUsedAt.toISOString(), firstSeenAt: s.createdAt.toISOString(), activeSessions: active ? 1 : 0, current: s.id === principal.sessionId });
      } else {
        existing.activeSessions += active ? 1 : 0;
        existing.current ||= s.id === principal.sessionId;
        if (s.createdAt.toISOString() < existing.firstSeenAt) existing.firstSeenAt = s.createdAt.toISOString();
      }
    }
    return [...devices.values()];
  }

  async revokeSession(principal: UserPrincipal, sessionId: string): Promise<void> {
    const session = await this.prisma.session.findFirst({ where: { id: sessionId, userId: principal.userId } });
    if (!session) throw new NotFoundException('Session not found');
    await this.auth.revokeSession(sessionId, 'revoked_by_user');
    await this.audit.record({ category: 'SECURITY', action: 'session.revoked', targetType: 'session', targetId: sessionId });
  }

  async revokeDevice(principal: UserPrincipal, deviceId: string): Promise<number> {
    const sessions = await this.prisma.session.findMany({ where: { userId: principal.userId, deviceId, revokedAt: null } });
    for (const s of sessions) await this.auth.revokeSession(s.id, 'device_revoked');
    await this.audit.record({ category: 'SECURITY', action: 'device.revoked', targetType: 'device', targetId: deviceId, metadata: { sessions: sessions.length } });
    return sessions.length;
  }

  async revokeOtherSessions(principal: UserPrincipal): Promise<number> {
    const count = await this.auth.revokeAllSessions(principal.userId, 'revoked_by_user', principal.sessionId);
    await this.audit.record({ category: 'SECURITY', action: 'session.revoked_all', targetType: 'user', targetId: principal.userId, metadata: { count } });
    return count;
  }

  async loginHistory(principal: UserPrincipal, page: number, pageSize: number): Promise<Paginated<LoginEventDto>> {
    const where = { userId: principal.userId };
    const [rows, total] = await Promise.all([
      this.prisma.loginEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.loginEvent.count({ where }),
    ]);
    return {
      items: rows.map((e) => ({ id: e.id, success: e.success, reason: e.reason, ip: e.ip, userAgent: e.userAgent, createdAt: e.createdAt.toISOString() })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Two-factor authentication
  // ---------------------------------------------------------------------------------------------

  async setupTwoFactor(principal: UserPrincipal): Promise<{ secret: string; otpauthUrl: string; qrCodeDataUrl: string }> {
    const user = await this.user(principal);
    if (user.twoFactorEnabledAt) throw new ConflictException('Two-factor authentication is already enabled');
    const secret = generateTotpSecret();
    await this.redis.client.set(`cm:2fa:pending:${user.id}`, this.secretBox.encrypt(secret), 'EX', 900);
    const url = otpauthUrl(secret, user.email, this.config.APP_NAME);
    return { secret, otpauthUrl: url, qrCodeDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
  }

  async enableTwoFactor(principal: UserPrincipal, code: string): Promise<{ recoveryCodes: string[] }> {
    const user = await this.user(principal);
    if (user.twoFactorEnabledAt) throw new ConflictException('Two-factor authentication is already enabled');
    const pending = await this.redis.client.get(`cm:2fa:pending:${user.id}`);
    if (!pending) throw new BadRequestException('Start setup again; the pending secret expired');
    const secret = this.secretBox.decrypt(pending);
    if (verifyTotp(secret, code) === null) throw new BadRequestException('The code is incorrect. Check your device clock and try again.');
    const codes = Array.from({ length: 10 }, recoveryCode);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { twoFactorSecret: pending, twoFactorEnabledAt: new Date() } }),
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.recoveryCode.createMany({ data: codes.map((c) => ({ userId: user.id, codeHash: sha256(c.replace('-', '')) })) }),
      this.prisma.session.update({ where: { id: principal.sessionId }, data: { mfaVerified: true } }),
    ]);
    await this.redis.client.del(`cm:2fa:pending:${user.id}`);
    await this.mail.send(user.email, { template: 'two-factor-changed', vars: { name: user.name ?? user.email, enabled: true } });
    await this.audit.record({ category: 'SECURITY', action: 'user.2fa_enabled', targetType: 'user', targetId: user.id });
    return { recoveryCodes: codes };
  }

  private async confirmSecondFactor(principal: UserPrincipal, password: string, code: string) {
    const user = await this.user(principal);
    if (!user.twoFactorEnabledAt) throw new BadRequestException('Two-factor authentication is not enabled');
    if (!(await verifyPassword(user.passwordHash, password))) throw new UnauthorizedException('Password is incorrect');
    if (!(await this.auth.checkTotp(user, code))) throw new UnauthorizedException('Invalid verification code');
    return user;
  }

  async disableTwoFactor(principal: UserPrincipal, password: string, code: string): Promise<void> {
    const user = await this.confirmSecondFactor(principal, password, code);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { twoFactorSecret: null, twoFactorEnabledAt: null } }),
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
    await this.mail.send(user.email, { template: 'two-factor-changed', vars: { name: user.name ?? user.email, enabled: false } });
    await this.audit.record({ category: 'SECURITY', action: 'user.2fa_disabled', targetType: 'user', targetId: user.id });
  }

  async regenerateRecoveryCodes(principal: UserPrincipal, password: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const user = await this.confirmSecondFactor(principal, password, code);
    const codes = Array.from({ length: 10 }, recoveryCode);
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.recoveryCode.createMany({ data: codes.map((c) => ({ userId: user.id, codeHash: sha256(c.replace('-', '')) })) }),
    ]);
    await this.audit.record({ category: 'SECURITY', action: 'user.recovery_codes_regenerated', targetType: 'user', targetId: user.id });
    return { recoveryCodes: codes };
  }

  async recoveryCodesRemaining(principal: UserPrincipal): Promise<number> {
    return this.prisma.recoveryCode.count({ where: { userId: principal.userId, usedAt: null } });
  }
}
