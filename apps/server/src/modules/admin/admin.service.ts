import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Job } from 'bullmq';
import { FORMATS, QUEUE_NAMES, QueueName, QUEUES, REDIS_KEYS } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { QueueService } from '../../common/queue.service';
import { SettingsService } from '../../common/settings.service';
import { AuditService } from '../../common/audit.service';
import { SecretBox } from '../../common/crypto';
import { AuthService, toUserDto } from '../auth/auth.service';
import { AssetsService } from '../assets/assets.service';
import { AssetPresenter, ASSET_INCLUDE } from '../assets/asset-presenter';
import { OrganizationsService } from '../organizations/organizations.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { StorageService } from '../storage/storage.service';
import { SystemService } from '../system/system.service';
import { MailService } from '../notifications/mail.service';
import { UsageCounterService } from '../../common/usage-counter';
import { toJobDto } from '../jobs/jobs.service';
import { toAuditDto } from '../system/audit-mapper';
import type { UserPrincipal } from '../auth/principal';
import type { Backup, Plan, Prisma } from '../../generated/prisma/client';

const page = <T>(items: T[], total: number, p: number, size: number) => ({ items, total, page: p, pageSize: size, totalPages: Math.max(1, Math.ceil(total / size)) });
const SETTING_KEYS = ['maintenance', 'registration', 'features', 'formats', 'defaults', 'email', 'storage', 'backup'] as const;
type SettingKey = (typeof SETTING_KEYS)[number];
const CRON = /^(\S+\s+){4}\S+$/;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly secretBox: SecretBox,
    private readonly auth: AuthService,
    private readonly assets: AssetsService,
    private readonly presenter: AssetPresenter,
    private readonly organizations: OrganizationsService,
    private readonly analytics: AnalyticsService,
    private readonly storage: StorageService,
    private readonly system: SystemService,
    private readonly mail: MailService,
    private readonly usage: UsageCounterService,
  ) {}

  // ---- Users ---------------------------------------------------------------------------------

  async users(q: { q?: string; platformRole?: 'USER' | 'SUPER_ADMIN'; suspended?: boolean; page: number; pageSize: number }) {
    const where: Prisma.UserWhereInput = {
      ...(q.q ? { OR: [{ email: { contains: q.q, mode: 'insensitive' } }, { name: { contains: q.q, mode: 'insensitive' } }] } : {}),
      ...(q.platformRole ? { platformRole: q.platformRole } : {}),
      ...(q.suspended === undefined ? {} : q.suspended ? { suspendedAt: { not: null } } : { suspendedAt: null }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { _count: { select: { memberships: true, sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } } } }),
      this.prisma.user.count({ where }),
    ]);
    return page(
      rows.map((u) => ({ ...toUserDto(u), suspendedAt: u.suspendedAt?.toISOString() ?? null, suspendedReason: u.suspendedReason, lockedUntil: u.lockedUntil?.toISOString() ?? null, lastLoginIp: u.lastLoginIp, organizationCount: u._count.memberships, activeSessions: u._count.sessions })),
      total,
      q.page,
      q.pageSize,
    );
  }

  async updateUser(admin: UserPrincipal, id: string, input: { platformRole?: 'USER' | 'SUPER_ADMIN'; suspended?: boolean; reason?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (id === admin.userId && (input.suspended || input.platformRole === 'USER')) throw new ForbiddenException('You cannot suspend or demote yourself');
    if (input.platformRole === 'USER' && user.platformRole === 'SUPER_ADMIN' && (await this.prisma.user.count({ where: { platformRole: 'SUPER_ADMIN', suspendedAt: null } })) <= 1) {
      throw new BadRequestException('At least one active super administrator is required');
    }
    const data: Prisma.UserUpdateInput = {};
    if (input.platformRole) data.platformRole = input.platformRole;
    if (input.suspended !== undefined) {
      data.suspendedAt = input.suspended ? new Date() : null;
      data.suspendedReason = input.suspended ? (input.reason?.slice(0, 500) ?? null) : null;
    }
    await this.prisma.user.update({ where: { id }, data });
    if (input.suspended) await this.auth.revokeAllSessions(id, 'suspended');
    if (input.platformRole) await this.auth.revokeAllSessions(id, 'role_changed');
    await this.audit.record({ category: 'ADMIN', action: input.suspended === undefined ? 'admin.user_role_changed' : input.suspended ? 'admin.user_suspended' : 'admin.user_unsuspended', targetType: 'user', targetId: id, metadata: { ...input, email: user.email } });
    return (await this.users({ q: user.email, page: 1, pageSize: 1 })).items[0];
  }

  async resetTwoFactor(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    await this.prisma.$transaction([this.prisma.user.update({ where: { id }, data: { twoFactorSecret: null, twoFactorEnabledAt: null } }), this.prisma.recoveryCode.deleteMany({ where: { userId: id } })]);
    await this.auth.revokeAllSessions(id, '2fa_reset');
    await this.mail.send(user.email, { template: 'two-factor-changed', vars: { name: user.name ?? user.email, enabled: false } });
    await this.audit.record({ category: 'ADMIN', action: 'admin.user_2fa_reset', targetType: 'user', targetId: id, metadata: { email: user.email } });
  }

  async deleteUser(admin: UserPrincipal, id: string) {
    if (id === admin.userId) throw new ForbiddenException('You cannot delete yourself');
    const user = await this.prisma.user.findUnique({ where: { id }, include: { memberships: true } });
    if (!user) throw new NotFoundException('User not found');
    for (const m of user.memberships.filter((m) => m.role === 'OWNER')) {
      const owners = await this.prisma.membership.count({ where: { organizationId: m.organizationId, role: 'OWNER' } });
      const members = await this.prisma.membership.count({ where: { organizationId: m.organizationId } });
      if (owners === 1 && members > 1) throw new ConflictException('The user is the only owner of an organization with other members. Transfer ownership first.');
      if (members === 1) await this.prisma.organization.update({ where: { id: m.organizationId }, data: { deletedAt: new Date() } });
    }
    await this.prisma.project.updateMany({ where: { organization: { deletedAt: { not: null } }, deletedAt: null }, data: { deletedAt: new Date() } });
    await this.prisma.user.delete({ where: { id } });
    await this.audit.record({ category: 'ADMIN', action: 'admin.user_deleted', targetType: 'user', targetId: id, metadata: { email: user.email } });
  }

  // ---- Organizations & projects -------------------------------------------------------------

  async organizationsList(q: { q?: string; suspended?: boolean; page: number; pageSize: number }) {
    const where: Prisma.OrganizationWhereInput = {
      deletedAt: null,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q, mode: 'insensitive' } }] } : {}),
      ...(q.suspended === undefined ? {} : q.suspended ? { suspendedAt: { not: null } } : { suspendedAt: null }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.organization.findMany({ where, include: { plan: true, projects: { where: { deletedAt: null }, select: { id: true, storageUsedBytes: true, parentId: true } }, memberships: { include: { user: true } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.organization.count({ where }),
    ]);
    const items = await Promise.all(
      rows.map(async (o) => {
        const limits = await this.organizations.effectiveLimits(o);
        const owner = o.memberships.find((m) => m.role === 'OWNER')?.user;
        return {
          id: o.id,
          name: o.name,
          slug: o.slug,
          plan: o.plan ? { id: o.plan.id, code: o.plan.code, name: o.plan.name } : null,
          owner: owner ? { id: owner.id, email: owner.email, name: owner.name } : null,
          memberCount: o.memberships.length,
          projectCount: o.projects.filter((p) => !p.parentId).length,
          storageUsedBytes: o.projects.reduce((s, p) => s + Number(p.storageUsedBytes), 0),
          storageQuotaBytes: limits.storageQuotaBytes,
          bandwidthQuotaBytes: limits.bandwidthQuotaBytes,
          maxProjects: limits.maxProjects,
          overrides: { storageQuotaBytes: o.storageQuotaBytes === null ? null : Number(o.storageQuotaBytes), bandwidthQuotaBytes: o.bandwidthQuotaBytes === null ? null : Number(o.bandwidthQuotaBytes), maxProjects: o.maxProjects },
          bandwidthUsedBytesThisMonth: await this.analytics.monthBandwidthFor(o.projects.map((p) => p.id)),
          suspended: !!o.suspendedAt,
          suspendedReason: o.suspendedReason,
          createdAt: o.createdAt.toISOString(),
        };
      }),
    );
    return page(items, total, q.page, q.pageSize);
  }

  async updateOrganization(id: string, input: { suspended?: boolean; reason?: string; planId?: string | null; storageQuotaBytes?: number | null; bandwidthQuotaBytes?: number | null; maxProjects?: number | null }) {
    const org = await this.prisma.organization.findFirst({ where: { id, deletedAt: null } });
    if (!org) throw new NotFoundException('Organization not found');
    if (input.planId && !(await this.prisma.plan.findUnique({ where: { id: input.planId } }))) throw new BadRequestException('Plan not found');
    const data: Prisma.OrganizationUncheckedUpdateInput = {};
    if (input.suspended !== undefined) {
      data.suspendedAt = input.suspended ? new Date() : null;
      data.suspendedReason = input.suspended ? (input.reason ?? null) : null;
    }
    if (input.planId !== undefined) data.planId = input.planId;
    if (input.storageQuotaBytes !== undefined) data.storageQuotaBytes = input.storageQuotaBytes === null ? null : BigInt(input.storageQuotaBytes);
    if (input.bandwidthQuotaBytes !== undefined) data.bandwidthQuotaBytes = input.bandwidthQuotaBytes === null ? null : BigInt(input.bandwidthQuotaBytes);
    if (input.maxProjects !== undefined) data.maxProjects = input.maxProjects;
    await this.prisma.organization.update({ where: { id }, data });
    for (const p of await this.prisma.project.findMany({ where: { organizationId: id }, select: { id: true, cloudName: true } })) {
      await this.redis.client.publish(REDIS_KEYS.invalidate, `project:${p.id}`);
    }
    await this.audit.record({ category: 'ADMIN', action: 'admin.organization_updated', organizationId: id, targetType: 'organization', targetId: id, metadata: input });
    return (await this.organizationsList({ q: org.slug, page: 1, pageSize: 1 })).items[0];
  }

  async projectsList(q: { q?: string; organizationId?: string; suspended?: boolean; page: number; pageSize: number }) {
    const where: Prisma.ProjectWhereInput = {
      deletedAt: null,
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { cloudName: { contains: q.q, mode: 'insensitive' } }] } : {}),
      ...(q.suspended === undefined ? {} : q.suspended ? { suspendedAt: { not: null } } : { suspendedAt: null }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.project.findMany({ where, include: { organization: { select: { id: true, name: true } }, _count: { select: { assets: { where: { deletedAt: null } } } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.project.count({ where }),
    ]);
    const items = await Promise.all(
      rows.map(async (p) => ({
        id: p.id,
        name: p.name,
        cloudName: p.cloudName,
        environment: p.environment,
        parentId: p.parentId,
        organization: p.organization,
        assetCount: p._count.assets,
        storageUsedBytes: Number(p.storageUsedBytes),
        storageQuotaBytes: Number(p.storageQuotaBytes),
        bandwidthQuotaBytes: Number(p.bandwidthQuotaBytes),
        bandwidthUsedBytesThisMonth: await this.usage.monthBandwidth(p.id),
        maxFileSizeBytes: Number(p.maxFileSizeBytes),
        apiRateLimitPerMinute: Number((p.settings as { apiRateLimitPerMinute?: number })?.apiRateLimitPerMinute) || null,
        suspended: !!p.suspendedAt,
        suspendedReason: p.suspendedReason,
        createdAt: p.createdAt.toISOString(),
      })),
    );
    return page(items, total, q.page, q.pageSize);
  }

  async updateProject(id: string, input: { suspended?: boolean; reason?: string; storageQuotaBytes?: number; bandwidthQuotaBytes?: number; maxFileSizeBytes?: number; apiRateLimitPerMinute?: number | null }) {
    const project = await this.prisma.project.findFirst({ where: { id, deletedAt: null } });
    if (!project) throw new NotFoundException('Project not found');
    const data: Prisma.ProjectUpdateInput = {};
    if (input.suspended !== undefined) {
      data.suspendedAt = input.suspended ? new Date() : null;
      data.suspendedReason = input.suspended ? (input.reason ?? null) : null;
    }
    if (input.storageQuotaBytes !== undefined) data.storageQuotaBytes = BigInt(input.storageQuotaBytes);
    if (input.bandwidthQuotaBytes !== undefined) data.bandwidthQuotaBytes = BigInt(input.bandwidthQuotaBytes);
    if (input.maxFileSizeBytes !== undefined) data.maxFileSizeBytes = BigInt(input.maxFileSizeBytes);
    if (input.apiRateLimitPerMinute !== undefined) data.settings = { ...(project.settings as object), apiRateLimitPerMinute: input.apiRateLimitPerMinute };
    await this.prisma.project.update({ where: { id }, data });
    await this.redis.client.publish(REDIS_KEYS.invalidate, `project:${id}`);
    const keys = await this.prisma.apiKey.findMany({ where: { projectId: id }, select: { apiKey: true } });
    if (keys.length) await this.redis.client.del(...keys.map((k) => `cm:apikey:${k.apiKey}`));
    await this.audit.record({ category: 'ADMIN', action: 'admin.project_updated', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id, metadata: input });
    return (await this.projectsList({ q: project.cloudName, page: 1, pageSize: 1 })).items[0];
  }

  async assetsList(q: { q?: string; organizationId?: string; projectId?: string; category?: string; status?: string; page: number; pageSize: number }) {
    const where: Prisma.AssetWhereInput = {
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.organizationId ? { project: { organizationId: q.organizationId } } : {}),
      ...(q.category ? { category: q.category as never } : {}),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.q ? { OR: [{ filename: { contains: q.q, mode: 'insensitive' } }, { publicId: { contains: q.q, mode: 'insensitive' } }, { sha256: q.q.toLowerCase() }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.asset.findMany({ where, include: { ...ASSET_INCLUDE, project: { include: { organization: { select: { id: true, name: true } } } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.asset.count({ where }),
    ]);
    return page(
      rows.map((a) => ({ ...this.presenter.toDto(a.project, a), project: { id: a.project.id, name: a.project.name, cloudName: a.project.cloudName }, organization: a.project.organization })),
      total,
      q.page,
      q.pageSize,
    );
  }

  async purgeAsset(id: string) {
    const asset = await this.prisma.asset.findUnique({ where: { id }, include: { project: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.assets.purgeAsset(id);
    await this.audit.record({ category: 'ADMIN', action: 'admin.asset_purged', organizationId: asset.project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id, metadata: { publicId: asset.publicId } });
  }

  // ---- Plans ---------------------------------------------------------------------------------

  private planDto(p: Plan & { _count?: { organizations: number } }) {
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      description: p.description,
      storageQuotaBytes: Number(p.storageQuotaBytes),
      bandwidthQuotaBytes: Number(p.bandwidthQuotaBytes),
      maxProjects: p.maxProjects,
      maxMembers: p.maxMembers,
      maxFileSizeBytes: Number(p.maxFileSizeBytes),
      features: (p.features as Record<string, boolean>) ?? {},
      priceMonthlyCents: p.priceMonthlyCents,
      currency: p.currency,
      isDefault: p.isDefault,
      active: p.active,
      organizationCount: p._count?.organizations ?? 0,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  async plans() {
    return (await this.prisma.plan.findMany({ include: { _count: { select: { organizations: true } } }, orderBy: { createdAt: 'asc' } })).map((p) => this.planDto(p));
  }

  async savePlan(id: string | null, input: Record<string, unknown>) {
    const data: Prisma.PlanUncheckedCreateInput = {
      code: String(input.code ?? ''),
      name: String(input.name ?? ''),
      description: (input.description as string | null) ?? null,
      storageQuotaBytes: BigInt(Number(input.storageQuotaBytes ?? 0)),
      bandwidthQuotaBytes: BigInt(Number(input.bandwidthQuotaBytes ?? 0)),
      maxProjects: Number(input.maxProjects ?? 0),
      maxMembers: Number(input.maxMembers ?? 0),
      maxFileSizeBytes: BigInt(Number(input.maxFileSizeBytes ?? 0)),
      features: (input.features as Prisma.InputJsonValue) ?? {},
      priceMonthlyCents: (input.priceMonthlyCents as number | null) ?? null,
      currency: (input.currency as string | null) ?? null,
      isDefault: !!input.isDefault,
      active: input.active === undefined ? true : !!input.active,
    };
    if (id) {
      const existing = await this.prisma.plan.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Plan not found');
      const patch = Object.fromEntries(Object.entries(data).filter(([k]) => k in input)) as Prisma.PlanUpdateInput;
      if (data.isDefault) await this.prisma.plan.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
      await this.prisma.plan.update({ where: { id }, data: patch });
    } else {
      if (!/^[a-z0-9_-]{2,40}$/.test(data.code)) throw new BadRequestException('code must be 2-40 lowercase letters, digits, "_" or "-"');
      if (!data.name) throw new BadRequestException('name is required');
      if (await this.prisma.plan.findUnique({ where: { code: data.code } })) throw new ConflictException('A plan with this code exists');
      if (data.isDefault) await this.prisma.plan.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      id = (await this.prisma.plan.create({ data })).id;
    }
    await this.audit.record({ category: 'ADMIN', action: 'admin.plan_saved', targetType: 'plan', targetId: id, metadata: { code: data.code } });
    return this.planDto((await this.prisma.plan.findUniqueOrThrow({ where: { id }, include: { _count: { select: { organizations: true } } } })));
  }

  async deletePlan(id: string) {
    const plan = await this.prisma.plan.findUnique({ where: { id }, include: { _count: { select: { organizations: true } } } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan._count.organizations > 0) throw new ConflictException('The plan is assigned to organizations; deactivate it instead');
    await this.prisma.plan.delete({ where: { id } });
    await this.audit.record({ category: 'ADMIN', action: 'admin.plan_deleted', targetType: 'plan', targetId: id, metadata: { code: plan.code } });
  }

  // ---- Settings ------------------------------------------------------------------------------

  private async settingValue(key: SettingKey): Promise<unknown> {
    switch (key) {
      case 'maintenance':
        return this.settings.maintenance();
      case 'registration':
        return this.settings.registration();
      case 'features':
        return this.settings.features();
      case 'formats':
        return this.settings.formats();
      case 'defaults':
        return this.settings.defaults();
      case 'storage':
        return this.settings.storageAllocation();
      case 'backup':
        return this.settings.backup();
      case 'email': {
        const e = await this.settings.email();
        return { host: e.host ?? process.env.SMTP_HOST ?? '', port: e.port ?? Number(process.env.SMTP_PORT ?? 587), secure: e.secure ?? process.env.SMTP_SECURE === 'true', user: e.user ?? process.env.SMTP_USER ?? null, passwordSet: !!e.passwordEncrypted || !!process.env.SMTP_PASSWORD, from: e.from ?? process.env.MAIL_FROM ?? '' };
      }
    }
  }

  async getSetting(key: string) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) throw new NotFoundException('Unknown setting');
    const row = await this.settings.row(key);
    const updatedBy = row?.updatedById ? await this.prisma.user.findUnique({ where: { id: row.updatedById }, select: { id: true, email: true } }) : null;
    return { key, value: await this.settingValue(key as SettingKey), updatedAt: row?.updatedAt.toISOString() ?? null, updatedBy };
  }

  async putSetting(admin: UserPrincipal, key: string, value: unknown) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) throw new NotFoundException('Unknown setting');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('value must be an object');
    const v = value as Record<string, unknown>;
    let stored: Record<string, unknown> = { ...(await this.settingValue(key as SettingKey) as object), ...v };
    switch (key) {
      case 'formats': {
        const allowed = Array.isArray(v.allowed) ? (v.allowed as string[]) : [];
        const unknown = allowed.filter((f) => !FORMATS.some((x) => x.format === f));
        if (unknown.length) throw new BadRequestException(`Unknown formats: ${unknown.join(', ')}`);
        stored = { allowed };
        break;
      }
      case 'storage': {
        for (const k of ['originalsCapBytes', 'derivedCapBytes', 'tempCapBytes', 'reservedFreeBytes']) if (!(Number(stored[k]) > 0)) throw new BadRequestException(`${k} must be positive`);
        const disk = await this.storage.disk();
        const total = Number(stored.originalsCapBytes) + Number(stored.derivedCapBytes) + Number(stored.tempCapBytes) + Number(stored.reservedFreeBytes);
        if (disk.totalBytes && total > disk.totalBytes) throw new BadRequestException(`The allocation (${total} bytes) exceeds the detected disk capacity (${disk.totalBytes} bytes)`);
        if (!(Number(stored.warningPercent) < Number(stored.criticalPercent))) throw new BadRequestException('warningPercent must be below criticalPercent');
        break;
      }
      case 'backup':
        if (!CRON.test(String(stored.schedule ?? '').trim())) throw new BadRequestException('schedule must be a 5-field cron expression (UTC)');
        if (!['DATABASE', 'ASSETS', 'FULL'].includes(String(stored.kind))) throw new BadRequestException('kind must be DATABASE, ASSETS or FULL');
        break;
      case 'email': {
        const previous = await this.settings.email();
        stored = {
          host: String(v.host ?? previous.host ?? ''),
          port: Number(v.port ?? previous.port ?? 587),
          secure: !!(v.secure ?? previous.secure),
          user: (v.user as string | null) ?? previous.user ?? null,
          from: String(v.from ?? previous.from ?? ''),
          passwordEncrypted: typeof v.password === 'string' ? (v.password ? this.secretBox.encrypt(v.password) : null) : (previous.passwordEncrypted ?? null),
        };
        break;
      }
      case 'defaults':
        for (const k of ['storageQuotaBytes', 'maxFileSizeBytes', 'maxProjects', 'apiRateLimitPerMinute', 'authRateLimitPerMinute', 'transformRateLimitPerMinute']) if (!(Number(stored[k]) > 0)) throw new BadRequestException(`${k} must be positive`);
        break;
    }
    await this.settings.set(key, stored, admin.userId);
    await this.audit.record({ category: 'ADMIN', action: `admin.setting_updated`, targetType: 'setting', targetId: key, metadata: { key, value: key === 'email' ? { ...stored, passwordEncrypted: stored.passwordEncrypted ? '[set]' : null } : stored } });
    return this.getSetting(key);
  }

  async testEmail(to: string) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new BadRequestException('A valid email address is required');
    const job = await this.queues.enqueue(QUEUES.email, 'test', { to, template: 'test', vars: {} }, { attempts: 1 });
    const done = await this.queues.waitFor(job.id, 20_000);
    if (done?.status === 'COMPLETED') return { sent: true, messageId: ((done.result as { messageId?: string }) ?? {}).messageId ?? null };
    throw new BadRequestException(`Sending failed: ${done?.error ?? 'timed out (is a worker running?)'}`);
  }

  // ---- Queues & workers ----------------------------------------------------------------------

  private queueName(name: string): QueueName {
    if (!(QUEUE_NAMES as readonly string[]).includes(name)) throw new NotFoundException('Unknown queue');
    return name as QueueName;
  }

  workers() {
    return this.system.workers();
  }

  async queueSummaries() {
    const workers = await this.system.workers();
    return Promise.all(
      QUEUE_NAMES.map(async (name) => {
        const queue = this.queues.queue(name);
        const counts = await queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed', 'paused', 'prioritized');
        const consumers = workers.filter((w) => w.status === 'online' && w.queues.includes(name));
        return {
          name,
          paused: await queue.isPaused(),
          counts: { waiting: (counts.waiting ?? 0) + (counts.prioritized ?? 0), active: counts.active ?? 0, completed: counts.completed ?? 0, failed: counts.failed ?? 0, delayed: counts.delayed ?? 0, paused: counts.paused ?? 0 },
          workers: consumers.length,
          concurrency: consumers.length ? consumers.reduce((s, w) => s + (w.concurrency[name] ?? 0), 0) : null,
        };
      }),
    );
  }

  async setPaused(name: string, paused: boolean) {
    const queue = this.queues.queue(this.queueName(name));
    if (paused) await queue.pause();
    else await queue.resume();
    await this.audit.record({ category: 'ADMIN', action: paused ? 'admin.queue_paused' : 'admin.queue_resumed', targetType: 'queue', targetId: name });
    return (await this.queueSummaries()).find((q) => q.name === name);
  }

  private async jobDto(name: string, job: Job) {
    const state = await job.getState();
    return {
      id: String(job.id),
      queue: name,
      name: job.name,
      state: (['waiting', 'active', 'completed', 'failed', 'delayed', 'paused'].includes(state) ? state : 'waiting') as 'waiting',
      data: job.data as Record<string, unknown>,
      progress: typeof job.progress === 'number' ? job.progress : 0,
      attemptsMade: job.attemptsMade,
      failedReason: job.failedReason ?? null,
      stacktrace: job.stacktrace ?? [],
      processingJobId: typeof job.data?.trackingId === 'string' ? job.data.trackingId : null,
      createdAt: new Date(job.timestamp).toISOString(),
      processedAt: job.processedOn ? new Date(job.processedOn).toISOString() : null,
      finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    };
  }

  async queueJobs(name: string, state: string, p: number, size: number) {
    const queue = this.queues.queue(this.queueName(name));
    const states = (state === 'waiting' ? ['waiting', 'prioritized'] : [state]) as ('waiting' | 'prioritized' | 'active' | 'completed' | 'failed' | 'delayed' | 'paused')[];
    const [jobs, counts] = await Promise.all([queue.getJobs(states, (p - 1) * size, p * size - 1, false), queue.getJobCounts(...states)]);
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    return page(await Promise.all(jobs.filter(Boolean).map((j) => this.jobDto(name, j))), total, p, size);
  }

  async retryQueueJob(name: string, id: string) {
    const job = await this.queues.queue(this.queueName(name)).getJob(id);
    if (!job) throw new NotFoundException('Job not found');
    if (!(await job.isFailed())) throw new BadRequestException('Only failed jobs can be retried');
    await job.retry('failed');
    if (typeof job.data?.trackingId === 'string') await this.prisma.processingJob.updateMany({ where: { id: job.data.trackingId }, data: { status: 'QUEUED', error: null, finishedAt: null } });
    await this.audit.record({ category: 'ADMIN', action: 'admin.job_retried', targetType: 'job', targetId: id, metadata: { queue: name } });
    return this.jobDto(name, job);
  }

  async removeQueueJob(name: string, id: string) {
    const job = await this.queues.queue(this.queueName(name)).getJob(id);
    if (!job) throw new NotFoundException('Job not found');
    if (await job.isActive()) throw new BadRequestException('Active jobs cannot be removed; cancel them instead');
    await job.remove();
    if (typeof job.data?.trackingId === 'string') await this.prisma.processingJob.updateMany({ where: { id: job.data.trackingId, status: { in: ['QUEUED', 'FAILED'] } }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    await this.audit.record({ category: 'ADMIN', action: 'admin.job_removed', targetType: 'job', targetId: id, metadata: { queue: name } });
  }

  // ---- Logs ----------------------------------------------------------------------------------

  async systemLogs(q: { level?: string; q?: string; cursor?: string; limit: number }) {
    const end = q.cursor ? `(${q.cursor}` : '+';
    const items = [];
    let cursor: string | null = null;
    let next = end;
    // Scan newest-first in batches until enough matching entries are found.
    for (let round = 0; round < 10 && items.length < q.limit; round++) {
      const batch = (await this.redis.client.xrevrange(REDIS_KEYS.logStream, next, '-', 'COUNT', 200)) as [string, string[]][];
      if (batch.length === 0) {
        cursor = null;
        break;
      }
      for (const [id, fields] of batch) {
        const f: Record<string, string> = {};
        for (let i = 0; i < fields.length; i += 2) f[fields[i]!] = fields[i + 1]!;
        cursor = id;
        if (q.level && f.level !== q.level) continue;
        if (q.q && !`${f.message} ${f.context}`.toLowerCase().includes(q.q.toLowerCase())) continue;
        items.push({ id, time: f.time ?? new Date(Number(id.split('-')[0])).toISOString(), level: (f.level ?? 'info') as 'info', process: f.process ?? '', message: f.message ?? '', requestId: f.requestId || null, context: { context: f.context || undefined } });
        if (items.length >= q.limit) break;
      }
      next = `(${cursor}`;
      if (batch.length < 200) {
        if (items.length < q.limit) cursor = null;
        break;
      }
    }
    return { items, nextCursor: items.length >= q.limit ? cursor : null };
  }

  async auditLogs(q: { categories?: ('AUTH' | 'SECURITY' | 'DATA' | 'ADMIN' | 'SYSTEM')[]; category?: string; action?: string; organizationId?: string; q?: string; from?: string; to?: string; page: number; pageSize: number }) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.categories ? { category: { in: q.categories } } : q.category ? { category: q.category as never } : {}),
      ...(q.action ? { action: { contains: q.action } } : {}),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.q ? { OR: [{ actorEmail: { contains: q.q, mode: 'insensitive' } }, { action: { contains: q.q } }, { ip: q.q }, { targetId: q.q }] } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), this.prisma.auditLog.count({ where })]);
    return page(rows.map(toAuditDto), total, q.page, q.pageSize);
  }

  // ---- Backups -------------------------------------------------------------------------------

  private async backupDto(b: Backup) {
    const createdBy = b.createdById ? await this.prisma.user.findUnique({ where: { id: b.createdById }, select: { id: true, email: true } }) : null;
    return {
      id: b.id,
      kind: b.kind,
      status: b.status,
      trigger: b.trigger as 'manual' | 'scheduled',
      destination: b.destination as 'local' | 's3',
      location: b.location,
      sizeBytes: b.sizeBytes === null ? null : Number(b.sizeBytes),
      checksum: b.checksum,
      error: b.error,
      createdBy,
      startedAt: b.startedAt.toISOString(),
      finishedAt: b.finishedAt?.toISOString() ?? null,
      verifiedAt: b.verifiedAt?.toISOString() ?? null,
      restoredAt: b.restoredAt?.toISOString() ?? null,
    };
  }

  async backups(p: number, size: number) {
    const [rows, total] = await Promise.all([this.prisma.backup.findMany({ orderBy: { startedAt: 'desc' }, skip: (p - 1) * size, take: size }), this.prisma.backup.count()]);
    return page(await Promise.all(rows.map((b) => this.backupDto(b))), total, p, size);
  }

  async createBackup(admin: UserPrincipal, kind: 'DATABASE' | 'ASSETS' | 'FULL') {
    if (await this.prisma.backup.findFirst({ where: { status: 'RUNNING', startedAt: { gt: new Date(Date.now() - 6 * 3600_000) } } })) throw new ConflictException('A backup is already running');
    const backup = await this.prisma.backup.create({ data: { kind, trigger: 'manual', destination: 'local', createdById: admin.userId } });
    await this.queues.enqueue(QUEUES.maintenance, 'maintenance.backup', { kind, trigger: 'manual', backupId: backup.id, createdById: admin.userId }, { attempts: 1, createdById: admin.userId });
    await this.audit.record({ category: 'ADMIN', action: 'admin.backup_started', targetType: 'backup', targetId: backup.id, metadata: { kind } });
    return this.backupDto(backup);
  }

  async verifyBackup(id: string) {
    const backup = await this.prisma.backup.findUnique({ where: { id } });
    if (!backup) throw new NotFoundException('Backup not found');
    const job = await this.queues.enqueue(QUEUES.maintenance, 'maintenance.verify_backup', { backupId: id }, { attempts: 1 });
    const done = await this.queues.waitFor(job.id, 120_000);
    if (done?.status === 'FAILED') throw new BadRequestException(`Verification failed: ${done.error}`);
    return this.backupDto(await this.prisma.backup.findUniqueOrThrow({ where: { id } }));
  }

  async restoreBackup(admin: UserPrincipal, id: string, confirm: string, scope?: string) {
    const backup = await this.prisma.backup.findUnique({ where: { id } });
    if (!backup) throw new NotFoundException('Backup not found');
    if (confirm !== id) throw new BadRequestException('Type the backup id in "confirm" to restore');
    if (backup.status !== 'COMPLETED') throw new BadRequestException('Only completed backups can be restored');
    const job = await this.queues.enqueue(QUEUES.maintenance, 'maintenance.restore', { backupId: id, scope: scope ?? backup.kind }, { attempts: 1, createdById: admin.userId });
    await this.audit.record({ category: 'ADMIN', action: 'admin.backup_restore_started', targetType: 'backup', targetId: id, metadata: { scope: scope ?? backup.kind } });
    return toJobDto(job);
  }

  // ---- Storage -------------------------------------------------------------------------------

  async storageReport() {
    const [disk, allocation, organizations, derivedByKind, originals, assets] = await Promise.all([
      this.analytics.diskUsage(),
      this.analytics.allocation(),
      this.prisma.organization.findMany({ where: { deletedAt: null }, include: { plan: true, projects: { where: { deletedAt: null }, select: { id: true, storageUsedBytes: true } } } }),
      this.prisma.derivative.groupBy({ by: ['kind'], _count: { _all: true }, _sum: { size: true } }),
      this.prisma.assetVersion.aggregate({ _count: { _all: true }, _sum: { size: true } }),
      this.prisma.asset.count({ where: { deletedAt: null } }),
    ]);
    const sumKinds = (kinds: string[]) => derivedByKind.filter((d) => kinds.includes(d.kind)).reduce((acc, d) => ({ objects: acc.objects + d._count._all, bytes: acc.bytes + Number(d._sum.size ?? 0) }), { objects: 0, bytes: 0 });
    const orgRows = await Promise.all(
      organizations.map(async (o) => {
        const limits = await this.organizations.effectiveLimits(o);
        return {
          organizationId: o.id,
          name: o.name,
          storageUsedBytes: o.projects.reduce((s, p) => s + Number(p.storageUsedBytes), 0),
          storageQuotaBytes: limits.storageQuotaBytes,
          bandwidthBytesThisMonth: await this.analytics.monthBandwidthFor(o.projects.map((p) => p.id)),
          bandwidthQuotaBytes: limits.bandwidthQuotaBytes,
        };
      }),
    );
    return {
      disks: [disk],
      allocation,
      prefixes: [
        { prefix: 'originals/', objects: originals._count._all, bytes: Number(originals._sum.size ?? 0) },
        { prefix: 'derived/', ...sumKinds(['TRANSFORM', 'VIDEO', 'AUDIO', 'THUMBNAIL', 'POSTER', 'PAGE', 'DOCUMENT', 'AI']) },
        { prefix: 'hls/', ...sumKinds(['HLS']) },
        { prefix: 'previews/', ...sumKinds(['PREVIEW']) },
      ],
      totals: {
        storageUsedBytes: orgRows.reduce((s, o) => s + o.storageUsedBytes, 0),
        storageQuotaBytes: orgRows.reduce((s, o) => s + o.storageQuotaBytes, 0),
        bandwidthBytesThisMonth: orgRows.reduce((s, o) => s + o.bandwidthBytesThisMonth, 0),
        assets,
      },
      organizations: orgRows.sort((a, b) => b.storageUsedBytes - a.storageUsedBytes),
    };
  }
}

