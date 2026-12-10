import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ORG_WIDE_ROLES, OrgRole, PLATFORM_SCOPE_ID, UsageSeriesPoint } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { UsageCounterService, utcDay } from '../../common/usage-counter';
import { SettingsService } from '../../common/settings.service';
import { AccessService } from '../access/access.service';
import { StorageService } from '../storage/storage.service';
import { AssetPresenter, ASSET_INCLUDE } from '../assets/asset-presenter';
import { toAuditDto } from '../system/audit-mapper';
import { isSuperAdmin, Principal } from '../auth/principal';
import type { Prisma } from '../../generated/prisma/client';

export type Interval = 'day' | 'week' | 'month' | 'year';
type Counters = Omit<UsageSeriesPoint, 'date' | 'storageBytes'>;

const COUNTER_FIELDS: (keyof Counters)[] = ['uploads', 'uploadBytes', 'failedUploads', 'requests', 'bandwidthBytes', 'cacheHits', 'cacheMisses', 'transformations', 'downloads', 'failedRequests', 'apiRequests', 'apiErrors', 'processingJobs', 'failedJobs', 'processingMs'];

export interface Scope {
  projectIds: string[];
  organizationIds: string[];
  /** Super admin viewing the whole platform. */
  platform: boolean;
  projectId: string | null;
  organizationId: string | null;
  /** Caller may see host-level data (disk, allocation). */
  canSeeHost: boolean;
}

const emptyCounters = (): Counters => Object.fromEntries(COUNTER_FIELDS.map((f) => [f, 0])) as Counters;

function startOfBucket(date: Date, interval: Interval): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (interval === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (interval === 'month') d.setUTCDate(1);
  if (interval === 'year') {
    d.setUTCMonth(0);
    d.setUTCDate(1);
  }
  return d;
}

function nextBucket(date: Date, interval: Interval): Date {
  const d = new Date(date);
  if (interval === 'day') d.setUTCDate(d.getUTCDate() + 1);
  if (interval === 'week') d.setUTCDate(d.getUTCDate() + 7);
  if (interval === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
  if (interval === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly usage: UsageCounterService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly presenter: AssetPresenter,
  ) {}

  /** Resolves which projects a request may aggregate over. */
  async scope(principal: Principal, input: { projectId?: string; organizationId?: string }): Promise<Scope> {
    if (input.projectId || principal.kind !== 'user') {
      const projectId = this.access.resolveProjectId(principal, input.projectId);
      const { project, role } = await this.access.project(principal, projectId, 'analytics:read');
      return { projectIds: [projectId], organizationIds: [project.organizationId], platform: false, projectId, organizationId: project.organizationId, canSeeHost: isSuperAdmin(principal) || (!!role && ORG_WIDE_ROLES.includes(role)) };
    }
    if (input.organizationId) {
      const { role } = await this.access.organization(principal, input.organizationId, 'org:read');
      const projectIds = await this.access.readableProjectIds(principal, input.organizationId);
      return { projectIds, organizationIds: [input.organizationId], platform: false, projectId: null, organizationId: input.organizationId, canSeeHost: isSuperAdmin(principal) || (!!role && ORG_WIDE_ROLES.includes(role as OrgRole)) };
    }
    if (isSuperAdmin(principal)) {
      const [projects, orgs] = await Promise.all([this.prisma.project.findMany({ where: { deletedAt: null }, select: { id: true } }), this.prisma.organization.findMany({ where: { deletedAt: null }, select: { id: true } })]);
      return { projectIds: projects.map((p) => p.id), organizationIds: orgs.map((o) => o.id), platform: true, projectId: null, organizationId: null, canSeeHost: true };
    }
    const memberships = await this.prisma.membership.findMany({ where: { userId: principal.userId, organization: { deletedAt: null } } });
    return {
      projectIds: await this.access.readableProjectIds(principal),
      organizationIds: memberships.map((m) => m.organizationId),
      platform: false,
      projectId: null,
      organizationId: null,
      canSeeHost: memberships.some((m) => ORG_WIDE_ROLES.includes(m.role as OrgRole)),
    };
  }

  parseRange(from?: string, to?: string, defaultDays = 30): { from: Date; to: Date } {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getTime() - (defaultDays - 1) * 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException('from/to must be ISO dates');
    if (start > end) throw new BadRequestException('from must be before to');
    if (end.getTime() - start.getTime() > 3660 * 86_400_000) throw new BadRequestException('The range is limited to 10 years');
    return { from: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())), to: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())) };
  }

  /** Daily rows from the rollup table plus today's not-yet-flushed Redis counters. */
  private async dailyRows(scope: Scope, from: Date, to: Date, includePlatformRow = false) {
    const ids = includePlatformRow ? [...scope.projectIds, PLATFORM_SCOPE_ID] : scope.projectIds;
    const rows = ids.length ? await this.prisma.usageDaily.findMany({ where: { projectId: { in: ids }, date: { gte: from, lte: to } } }) : [];
    const today = utcDay();
    if (today >= utcDay(from) && today <= utcDay(to) && ids.length) {
      const live = await this.usage.today(ids);
      rows.push({ id: 'live', projectId: 'live', date: new Date(`${today}T00:00:00Z`), ...Object.fromEntries(COUNTER_FIELDS.map((f) => [f, f === 'uploadBytes' || f === 'bandwidthBytes' || f === 'processingMs' ? BigInt(live[f] ?? 0) : live[f] ?? 0])), storageBytes: null, assetCount: null } as never);
    }
    return rows;
  }

  async timeseries(principal: Principal, input: { projectId?: string; organizationId?: string; from?: string; to?: string; interval?: Interval }) {
    const interval = input.interval ?? 'day';
    const scope = await this.scope(principal, input);
    const { from, to } = this.parseRange(input.from, input.to, interval === 'day' ? 30 : interval === 'week' ? 84 : interval === 'month' ? 365 : 1825);
    const rows = await this.dailyRows(scope, from, to, scope.platform);
    const buckets = new Map<string, Counters & { storage: Map<string, { date: Date; bytes: number }> }>();
    for (let d = startOfBucket(from, interval); d <= to; d = nextBucket(d, interval)) buckets.set(utcDay(d), { ...emptyCounters(), storage: new Map() });
    for (const row of rows) {
      const key = utcDay(startOfBucket(row.date, interval));
      const bucket = buckets.get(key);
      if (!bucket) continue;
      for (const field of COUNTER_FIELDS) bucket[field] += Number((row as unknown as Record<string, number | bigint>)[field] ?? 0);
      if (row.storageBytes !== null && row.projectId !== PLATFORM_SCOPE_ID) {
        const prev = bucket.storage.get(row.projectId);
        if (!prev || prev.date <= row.date) bucket.storage.set(row.projectId, { date: row.date, bytes: Number(row.storageBytes) });
      }
    }
    const points: UsageSeriesPoint[] = [...buckets.entries()].map(([date, b]) => {
      const { storage, ...counters } = b;
      return { date, ...counters, storageBytes: storage.size ? [...storage.values()].reduce((s, v) => s + v.bytes, 0) : null };
    });
    const totals = emptyCounters();
    for (const p of points) for (const f of COUNTER_FIELDS) totals[f] += p[f];
    const lastStorage = [...points].reverse().find((p) => p.storageBytes !== null)?.storageBytes ?? null;
    return {
      interval,
      from: utcDay(from),
      to: utcDay(to),
      points,
      totals: {
        ...totals,
        storageBytes: lastStorage,
        cacheHitRatio: totals.cacheHits + totals.cacheMisses > 0 ? totals.cacheHits / (totals.cacheHits + totals.cacheMisses) : null,
        avgProcessingMs: totals.processingJobs > 0 ? Math.round(totals.processingMs / totals.processingJobs) : null,
      },
    };
  }

  async topAssets(principal: Principal, input: { projectId?: string; organizationId?: string; from?: string; to?: string; metric?: 'requests' | 'bandwidth' | 'downloads'; limit?: number }) {
    const scope = await this.scope(principal, input);
    const { from, to } = this.parseRange(input.from, input.to);
    if (!scope.projectIds.length) return [];
    const metric = input.metric === 'bandwidth' ? 'bandwidthBytes' : input.metric === 'downloads' ? 'downloads' : 'requests';
    const groups = await this.prisma.assetStatDaily.groupBy({
      by: ['assetId'],
      where: { projectId: { in: scope.projectIds }, date: { gte: from, lte: to } },
      _sum: { requests: true, downloads: true, bandwidthBytes: true },
      orderBy: { _sum: { [metric]: 'desc' } },
      take: Math.min(100, input.limit ?? 10),
    });
    const assets = await this.prisma.asset.findMany({ where: { id: { in: groups.map((g) => g.assetId) } }, include: { project: true } });
    return groups
      .map((g) => {
        const asset = assets.find((a) => a.id === g.assetId);
        if (!asset) return null;
        return {
          assetId: asset.id,
          projectId: asset.projectId,
          publicId: asset.publicId,
          filename: asset.filename,
          category: asset.category,
          format: asset.format,
          thumbnailUrl: this.presenter.thumbnailUrl(asset.project, asset),
          requests: g._sum.requests ?? 0,
          bandwidthBytes: Number(g._sum.bandwidthBytes ?? 0),
          downloads: g._sum.downloads ?? 0,
        };
      })
      .filter(Boolean);
  }

  async topProjects(principal: Principal, input: { organizationId?: string; from?: string; to?: string; metric?: 'requests' | 'bandwidth' | 'uploads' | 'storage'; limit?: number }) {
    const scope = await this.scope(principal, { organizationId: input.organizationId });
    const { from, to } = this.parseRange(input.from, input.to);
    if (!scope.projectIds.length) return [];
    const [groups, projects] = await Promise.all([
      this.prisma.usageDaily.groupBy({ by: ['projectId'], where: { projectId: { in: scope.projectIds }, date: { gte: from, lte: to } }, _sum: { requests: true, bandwidthBytes: true, uploads: true } }),
      this.prisma.project.findMany({ where: { id: { in: scope.projectIds } }, select: { id: true, name: true, cloudName: true, environment: true, storageUsedBytes: true } }),
    ]);
    const rows = projects.map((p) => {
      const g = groups.find((x) => x.projectId === p.id);
      return { projectId: p.id, name: p.name, cloudName: p.cloudName, environment: p.environment, requests: g?._sum.requests ?? 0, bandwidthBytes: Number(g?._sum.bandwidthBytes ?? 0), uploads: g?._sum.uploads ?? 0, storageBytes: Number(p.storageUsedBytes) };
    });
    const key = input.metric === 'bandwidth' ? 'bandwidthBytes' : input.metric === 'uploads' ? 'uploads' : input.metric === 'storage' ? 'storageBytes' : 'requests';
    return rows.sort((a, b) => b[key] - a[key]).slice(0, Math.min(100, input.limit ?? 10));
  }

  async formats(principal: Principal, input: { projectId?: string; organizationId?: string }) {
    const scope = await this.scope(principal, input);
    if (!scope.projectIds.length) return [];
    const groups = await this.prisma.asset.groupBy({ by: ['format', 'category'], where: { projectId: { in: scope.projectIds }, deletedAt: null }, _count: { _all: true }, _sum: { size: true }, orderBy: { _count: { format: 'desc' } } });
    return groups.map((g) => ({ format: g.format, category: g.category, count: g._count._all, bytes: Number(g._sum.size ?? 0) }));
  }

  private async categories(projectIds: string[]) {
    if (!projectIds.length) return [];
    const groups = await this.prisma.asset.groupBy({ by: ['category'], where: { projectId: { in: projectIds }, deletedAt: null }, _count: { _all: true }, _sum: { size: true } });
    return groups.map((g) => ({ category: g.category, count: g._count._all, bytes: Number(g._sum.size ?? 0) }));
  }

  private async monthBandwidth(projectIds: string[]): Promise<number> {
    let total = 0;
    for (const id of projectIds) total += await this.usage.monthBandwidth(id);
    return total;
  }

  async allocation() {
    const [capacity, report] = await Promise.all([this.settings.storageAllocation(), this.storage.capacity()]);
    return {
      originalsCapBytes: capacity.originalsCapBytes,
      originalsUsedBytes: report.originalsBytes,
      derivedCapBytes: capacity.derivedCapBytes,
      derivedUsedBytes: report.derivedBytes,
      tempCapBytes: capacity.tempCapBytes,
      tempUsedBytes: 0,
      reservedFreeBytes: capacity.reservedFreeBytes,
      diskTotalBytes: report.disk.totalBytes || null,
    };
  }

  async diskUsage() {
    const [disk, allocation] = await Promise.all([this.storage.disk(), this.settings.storageAllocation()]);
    return {
      path: disk.path,
      totalBytes: disk.totalBytes,
      usedBytes: disk.usedBytes,
      freeBytes: disk.freeBytes,
      percent: Math.round(disk.usedPercent * 10) / 10,
      status: disk.usedPercent >= allocation.criticalPercent ? 'critical' : disk.usedPercent >= allocation.warningPercent ? 'warning' : 'ok',
    } as const;
  }

  async usageSummary(principal: Principal, input: { projectId?: string; organizationId?: string }) {
    const scope = await this.scope(principal, input);
    const ids = scope.projectIds;
    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    const [projects, live, trashed, byCategory, derivatives, versions, assetCounts] = await Promise.all([
      this.prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, cloudName: true, environment: true, parentId: true, storageUsedBytes: true, storageQuotaBytes: true, bandwidthQuotaBytes: true } }),
      this.prisma.asset.count({ where: { projectId: { in: ids }, deletedAt: null } }),
      this.prisma.asset.aggregate({ where: { projectId: { in: ids }, deletedAt: { not: null } }, _count: { _all: true }, _sum: { size: true } }),
      this.categories(ids),
      this.prisma.derivative.aggregate({ where: { projectId: { in: ids } }, _count: { _all: true }, _sum: { size: true } }),
      this.prisma.$queryRaw<{ count: bigint; bytes: bigint | null }[]>`
        SELECT count(*)::bigint AS count, sum(v.size)::bigint AS bytes FROM "AssetVersion" v JOIN "Asset" a ON a.id = v."assetId"
        WHERE a."projectId" = ANY(${ids}::uuid[]) AND v.version <> a.version`,
      this.prisma.asset.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
    ]);
    const rows = await Promise.all(
      projects.map(async (p) => ({
        projectId: p.id,
        name: p.name,
        cloudName: p.cloudName,
        environment: p.environment,
        parentId: p.parentId,
        assetCount: assetCounts.find((c) => c.projectId === p.id)?._count._all ?? 0,
        storageUsedBytes: Number(p.storageUsedBytes),
        storageQuotaBytes: Number(p.storageQuotaBytes),
        bandwidthUsedBytes: await this.usage.monthBandwidth(p.id),
        bandwidthQuotaBytes: Number(p.bandwidthQuotaBytes),
      })),
    );
    const usedBytes = rows.reduce((s, r) => s + r.storageUsedBytes, 0);
    const quotaBytes = rows.reduce((s, r) => s + r.storageQuotaBytes, 0);
    const bwUsed = rows.reduce((s, r) => s + r.bandwidthUsedBytes, 0);
    const bwQuota = rows.some((r) => r.bandwidthQuotaBytes === 0) ? 0 : rows.reduce((s, r) => s + r.bandwidthQuotaBytes, 0);
    return {
      projectId: scope.projectId,
      organizationId: scope.organizationId,
      storage: { usedBytes, quotaBytes, availableBytes: quotaBytes ? Math.max(0, quotaBytes - usedBytes) : null, percent: quotaBytes ? Math.round((usedBytes / quotaBytes) * 1000) / 10 : null },
      bandwidth: { periodStart: utcDay(periodStart), periodEnd: utcDay(periodEnd), usedBytes: bwUsed, quotaBytes: bwQuota, percent: bwQuota ? Math.round((bwUsed / bwQuota) * 1000) / 10 : null },
      assets: { total: live, trashed: trashed._count._all, trashedBytes: Number(trashed._sum.size ?? 0), byCategory },
      derivatives: { count: derivatives._count._all, bytes: Number(derivatives._sum.size ?? 0) },
      versions: { count: Number(versions[0]?.count ?? 0), bytes: Number(versions[0]?.bytes ?? 0) },
      projects: rows,
      disk: scope.canSeeHost ? await this.diskUsage() : null,
      allocation: scope.canSeeHost ? await this.allocation() : null,
    };
  }

  async overview(principal: Principal, input: { projectId?: string; organizationId?: string; from?: string; to?: string }) {
    const scope = await this.scope(principal, input);
    const { from, to } = this.parseRange(input.from, input.to);
    const ids = scope.projectIds;
    const series = await this.timeseries(principal, { ...input, from: utcDay(from), to: utcDay(to), interval: 'day' });
    const today = series.points.find((p) => p.date === utcDay()) ?? null;
    const assetWhere: Prisma.AssetWhereInput = { projectId: { in: ids } };
    const [users, projects, categories, trashedAssets, jobs, activeTransformations, recentActivity, recentAssets, usage] = await Promise.all([
      scope.platform ? this.prisma.user.count() : this.prisma.membership.findMany({ where: { organizationId: { in: scope.organizationIds } }, distinct: ['userId'], select: { userId: true } }).then((r) => r.length),
      this.prisma.project.count({ where: { id: { in: ids } } }),
      this.categories(ids),
      this.prisma.asset.count({ where: { ...assetWhere, deletedAt: { not: null } } }),
      this.prisma.processingJob.groupBy({ by: ['status'], where: { projectId: { in: ids } }, _count: { _all: true } }),
      this.prisma.derivative.count({ where: { projectId: { in: ids }, lastAccessedAt: { gte: from } } }),
      this.prisma.auditLog.findMany({
        where: scope.platform ? {} : scope.projectId ? { projectId: scope.projectId } : { OR: [{ organizationId: { in: scope.organizationIds } }, { projectId: { in: ids } }] },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.asset.findMany({ where: { ...assetWhere, deletedAt: null }, include: { ...ASSET_INCLUDE, project: true }, orderBy: { createdAt: 'desc' }, take: 8 }),
      this.usageSummary(principal, scope.projectId ? { projectId: scope.projectId } : scope.organizationId ? { organizationId: scope.organizationId } : {}),
    ]);
    const count = (c: string) => categories.find((x) => x.category === c)?.count ?? 0;
    const jobCount = (s: string) => jobs.find((j) => j.status === s)?._count._all ?? 0;
    const recentUploads = [];
    for (const asset of recentAssets) recentUploads.push(...(await this.presenter.toDtos(asset.project, [asset], principal.kind === 'user' ? principal.userId : undefined)));
    const disk = scope.canSeeHost ? await this.storage.disk() : null;
    return {
      scope: { organizationId: scope.organizationId, projectId: scope.projectId, from: utcDay(from), to: utcDay(to) },
      totals: {
        users,
        organizations: scope.organizationIds.length,
        projects,
        assets: categories.reduce((s, c) => s + c.count, 0),
        images: count('IMAGE'),
        videos: count('VIDEO'),
        documents: count('DOCUMENT'),
        audio: count('AUDIO'),
        archives: count('ARCHIVE'),
        trashedAssets,
      },
      storage: { usedBytes: usage.storage.usedBytes, quotaBytes: usage.storage.quotaBytes, availableBytes: usage.storage.availableBytes, diskCapacityBytes: disk?.totalBytes ?? null, diskFreeBytes: disk?.freeBytes ?? null },
      bandwidthBytes: series.totals.bandwidthBytes,
      bandwidthMonth: { usedBytes: usage.bandwidth.usedBytes, quotaBytes: usage.bandwidth.quotaBytes },
      apiRequestsToday: today?.apiRequests ?? 0,
      uploads: { successful: series.totals.uploads, failed: series.totals.failedUploads, bytes: series.totals.uploadBytes },
      jobs: { queued: jobCount('QUEUED'), active: jobCount('ACTIVE'), completed: jobCount('COMPLETED'), failed: jobCount('FAILED'), cancelled: jobCount('CANCELLED') },
      transformations: series.totals.transformations,
      activeTransformations,
      cacheHitRatio: series.totals.cacheHitRatio,
      series: series.points,
      categories,
      recentActivity: recentActivity.map(toAuditDto),
      recentUploads,
    };
  }

  /** Data used by exports: timeseries + top assets + formats. */
  async exportData(principal: Principal, input: { projectId?: string; organizationId?: string; from?: string; to?: string; interval?: Interval }) {
    const scope = await this.scope(principal, input);
    if (!scope.projectIds.length) throw new ForbiddenException('Nothing to export');
    const [series, top, formats] = await Promise.all([this.timeseries(principal, input), this.topAssets(principal, { ...input, limit: 25 }), this.formats(principal, input)]);
    return { scope, series, top, formats };
  }

  async monthBandwidthFor(projectIds: string[]): Promise<number> {
    return this.monthBandwidth(projectIds);
  }
}
