import { Inject, Injectable, Logger } from '@nestjs/common';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CATEGORY_URL_SEGMENT, formatBytes, PLATFORM_SCOPE_ID, QUEUE_NAMES, REDIS_KEYS, type QueueName } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { RedisService } from '../../common/redis.service';
import { QueueService } from '../../common/queue.service';
import { SettingsService } from '../../common/settings.service';
import { USAGE_FIELDS, utcDay } from '../../common/usage-counter';
import { StorageService } from '../../modules/storage/storage.service';
import { UploadsService } from '../../modules/uploads/uploads.service';
import { AssetsService } from '../../modules/assets/assets.service';
import { AssetPresenter } from '../../modules/assets/asset-presenter';
import { MailService } from '../../modules/notifications/mail.service';
import { WebhookEmitter } from '../../modules/webhooks/webhook-emitter';

// Atomically read and delete a counter hash so concurrent increments land in a fresh key.
const TAKE_HASH = `local v = redis.call('HGETALL', KEYS[1]); redis.call('DEL', KEYS[1]); return v`;

function pairs(flat: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < flat.length; i += 2) out[flat[i]!] = flat[i + 1]!;
  return out;
}

@Injectable()
export class MaintenanceProcessor {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly uploads: UploadsService,
    private readonly assets: AssetsService,
    private readonly presenter: AssetPresenter,
    private readonly mail: MailService,
    private readonly webhooks: WebhookEmitter,
  ) {}

  /** Moves live Redis counters into UsageDaily / AssetStatDaily (runs every minute). */
  async rollup() {
    let usageKeys = 0;
    let assetKeys = 0;
    for (let batch = 0; batch < 50; batch++) {
      const keys = await this.redis.client.spop(REDIS_KEYS.usageDirty, 500);
      if (!keys.length) break;
      for (const key of keys) {
        const [, , projectId, day] = key.split(':');
        if (!projectId || !day) continue;
        const values = pairs((await this.redis.client.eval(TAKE_HASH, 1, key)) as string[]);
        if (Object.keys(values).length === 0) continue;
        const increments: Record<string, { increment: number | bigint }> = {};
        const create: Record<string, number | bigint> = {};
        for (const field of USAGE_FIELDS) {
          const n = Number(values[field] ?? 0);
          if (!n) continue;
          const v = field === 'uploadBytes' || field === 'bandwidthBytes' || field === 'processingMs' ? BigInt(n) : n;
          increments[field] = { increment: v };
          create[field] = v;
        }
        await this.prisma.usageDaily.upsert({ where: { projectId_date: { projectId, date: new Date(`${day}T00:00:00Z`) } }, create: { projectId, date: new Date(`${day}T00:00:00Z`), ...create }, update: increments });
        usageKeys++;
      }
    }
    for (let batch = 0; batch < 50; batch++) {
      const keys = await this.redis.client.spop(REDIS_KEYS.assetStatDirty, 500);
      if (!keys.length) break;
      for (const key of keys) {
        const [, , assetId, day] = key.split(':');
        const values = pairs((await this.redis.client.eval(TAKE_HASH, 1, key)) as string[]);
        if (!assetId || !day || !values.projectId) continue;
        const requests = Number(values.requests ?? 0);
        const downloads = Number(values.downloads ?? 0);
        const bandwidthBytes = BigInt(values.bandwidthBytes ?? 0);
        const date = new Date(`${day}T00:00:00Z`);
        try {
          await this.prisma.assetStatDaily.upsert({
            where: { assetId_date: { assetId, date } },
            create: { assetId, projectId: values.projectId, date, requests, downloads, bandwidthBytes },
            update: { requests: { increment: requests }, downloads: { increment: downloads }, bandwidthBytes: { increment: bandwidthBytes } },
          });
          if (requests) await this.prisma.asset.updateMany({ where: { id: assetId }, data: { lastAccessedAt: new Date() } });
          assetKeys++;
        } catch {
          // The asset was purged since the counter was written.
        }
      }
    }
    await this.snapshotStorage();
    return { usageKeys, assetKeys };
  }

  /** Records today's storage size and asset count per project for growth charts. */
  private async snapshotStorage(): Promise<void> {
    const marker = await this.redis.client.set('cm:snapshot:lock', '1', 'EX', 600, 'NX');
    if (!marker) return;
    const date = new Date(`${utcDay()}T00:00:00Z`);
    const projects = await this.prisma.project.findMany({ where: { deletedAt: null }, select: { id: true, storageUsedBytes: true } });
    const counts = await this.prisma.asset.groupBy({ by: ['projectId'], where: { deletedAt: null }, _count: { _all: true } });
    const countMap = new Map(counts.map((c) => [c.projectId, c._count._all]));
    for (const p of projects) {
      await this.prisma.usageDaily.upsert({
        where: { projectId_date: { projectId: p.id, date } },
        create: { projectId: p.id, date, storageBytes: p.storageUsedBytes, assetCount: countMap.get(p.id) ?? 0 },
        update: { storageBytes: p.storageUsedBytes, assetCount: countMap.get(p.id) ?? 0 },
      });
    }
    const total = projects.reduce((s, p) => s + p.storageUsedBytes, 0n);
    await this.prisma.usageDaily.upsert({
      where: { projectId_date: { projectId: PLATFORM_SCOPE_ID, date } },
      create: { projectId: PLATFORM_SCOPE_ID, date, storageBytes: total, assetCount: [...countMap.values()].reduce((a, b) => a + b, 0) },
      update: { storageBytes: total, assetCount: [...countMap.values()].reduce((a, b) => a + b, 0) },
    });
  }

  /** Hourly lifecycle: expired uploads, recycle-bin retention, derivative LRU, temp files, old logs. */
  async cleanup() {
    const result: Record<string, number> = {};
    result.expiredUploadSessions = await this.uploads.expireSessions();
    result.jobsReconciled = await this.reconcileJobs();

    // Recycle bin retention per project.
    const projects = await this.prisma.project.findMany({ select: { id: true, trashRetentionDays: true, derivativeRetentionDays: true, deletedAt: true } });
    let purged = 0;
    for (const p of projects) {
      const cutoff = p.deletedAt ? new Date() : new Date(Date.now() - p.trashRetentionDays * 86_400_000);
      const doomed = await this.prisma.asset.findMany({ where: { projectId: p.id, ...(p.deletedAt ? {} : { deletedAt: { lt: cutoff } }) }, select: { id: true }, take: 500 });
      for (const a of doomed) {
        await this.assets.purgeAsset(a.id).catch((e) => this.logger.warn(`purge ${a.id}: ${(e as Error).message}`));
        purged++;
      }
      if (p.deletedAt && doomed.length === 0) {
        // Deleted project fully emptied: remove its rows (cascades keys, folders, presets…).
        await this.prisma.project.delete({ where: { id: p.id } }).catch(() => undefined);
      }
    }
    result.purgedAssets = purged;

    // Quarantined records older than 30 days.
    const quarantined = await this.prisma.asset.findMany({ where: { status: 'QUARANTINED', updatedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } }, select: { id: true }, take: 500 });
    for (const a of quarantined) await this.assets.purgeAsset(a.id).catch(() => undefined);
    result.purgedQuarantined = quarantined.length;

    // Derivatives unused for longer than the project's retention.
    let evicted = 0;
    for (const p of projects) {
      const stale = await this.prisma.derivative.findMany({ where: { projectId: p.id, kind: 'TRANSFORM', lastAccessedAt: { lt: new Date(Date.now() - p.derivativeRetentionDays * 86_400_000) } }, take: 1000 });
      if (stale.length) {
        await this.storage.driver.deleteMany(stale.map((d) => d.objectKey));
        evicted += (await this.prisma.derivative.deleteMany({ where: { id: { in: stale.map((d) => d.id) } } })).count;
      }
    }
    // Derived storage cap: evict least recently used transformations above the allocation.
    const allocation = await this.settings.storageAllocation();
    const derivedBytes = Number((await this.prisma.derivative.aggregate({ _sum: { size: true } }))._sum.size ?? 0);
    let excess = derivedBytes - allocation.derivedCapBytes * 0.9;
    while (excess > 0) {
      const batch = await this.prisma.derivative.findMany({ where: { kind: 'TRANSFORM' }, orderBy: { lastAccessedAt: 'asc' }, take: 500 });
      if (batch.length === 0) break;
      await this.storage.driver.deleteMany(batch.map((d) => d.objectKey));
      await this.prisma.derivative.deleteMany({ where: { id: { in: batch.map((d) => d.id) } } });
      excess -= batch.reduce((s, d) => s + Number(d.size), 0);
      evicted += batch.length;
    }
    result.evictedDerivatives = evicted;

    // Temporary files older than 6 hours.
    let tempRemoved = 0;
    try {
      for (const entry of await readdir(this.config.tempDir)) {
        const path = join(this.config.tempDir, entry);
        const info = await stat(path).catch(() => null);
        if (info && Date.now() - info.mtimeMs > 6 * 3600_000) {
          await rm(path, { recursive: true, force: true });
          tempRemoved++;
        }
      }
    } catch {
      /* temp dir may not exist yet */
    }
    result.tempFilesRemoved = tempRemoved;

    // Log retention.
    const days = (n: number) => new Date(Date.now() - n * 86_400_000);
    result.apiLogsDeleted = (await this.prisma.apiRequestLog.deleteMany({ where: { createdAt: { lt: days(30) } } })).count;
    result.webhookDeliveriesDeleted = (await this.prisma.webhookDelivery.deleteMany({ where: { createdAt: { lt: days(30) } } })).count;
    result.sessionsDeleted = (await this.prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: days(1) } }, { revokedAt: { lt: days(30) } }] } })).count;
    result.tokensDeleted = (await this.prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: days(7) } } })).count;
    result.jobsDeleted = (await this.prisma.processingJob.deleteMany({ where: { status: { in: ['COMPLETED', 'CANCELLED'] }, createdAt: { lt: days(90) } } })).count;
    result.notificationsDeleted = (await this.prisma.notification.deleteMany({ where: { readAt: { lt: days(90) } } })).count;
    return result;
  }

  /**
   * Settles tracking rows that stayed QUEUED/ACTIVE for over an hour although BullMQ already
   * finished (or dropped) the job, e.g. when a worker died before recording the outcome.
   */
  private async reconcileJobs(): Promise<number> {
    const stale = await this.prisma.processingJob.findMany({ where: { status: { in: ['QUEUED', 'ACTIVE'] }, updatedAt: { lt: new Date(Date.now() - 3_600_000) } }, orderBy: { updatedAt: 'asc' }, take: 500 });
    let settled = 0;
    for (const row of stale) {
      if (!(QUEUE_NAMES as readonly string[]).includes(row.queue)) continue;
      const job = await this.queues.queue(row.queue as QueueName).getJob(row.bullJobId ?? row.id);
      const state = job ? await job.getState() : 'missing';
      if (state === 'completed') {
        await this.prisma.processingJob.update({ where: { id: row.id }, data: { status: 'COMPLETED', progress: 100, result: (job?.returnvalue ?? {}) as Prisma.InputJsonValue, finishedAt: job?.finishedOn ? new Date(job.finishedOn) : new Date(), error: null } });
      } else if (state === 'failed' || state === 'missing') {
        const error = job?.failedReason || 'The queue no longer has this job; its outcome was never recorded';
        await this.prisma.processingJob.update({ where: { id: row.id }, data: { status: 'FAILED', error: error.slice(0, 2000), finishedAt: job?.finishedOn ? new Date(job.finishedOn) : new Date() } });
      } else {
        continue; // still waiting, delayed or running
      }
      settled++;
    }
    return settled;
  }

  /** Disk thresholds and per-project quota warnings (every 5 minutes), deduplicated in Redis. */
  async storageCheck() {
    const report = await this.storage.capacity();
    if (report.level !== 'ok' && (await this.redis.client.set(`cm:alert:disk:${report.level}`, '1', 'EX', 6 * 3600, 'NX'))) {
      const admins = await this.prisma.user.findMany({ where: { platformRole: 'SUPER_ADMIN', suspendedAt: null } });
      const detail = `${report.reasons.join('; ')}. Free: ${formatBytes(report.disk.freeBytes)} of ${formatBytes(report.disk.totalBytes)}.${report.uploadsBlocked ? ' Uploads are paused until space is freed.' : ''}`;
      for (const admin of admins) {
        await this.prisma.notification.create({ data: { userId: admin.id, type: 'storage.disk', severity: report.level === 'critical' ? 'error' : 'warning', title: `Storage ${report.level}`, body: detail, link: '/admin/storage' } });
        await this.mail.send(admin.email, { template: 'storage-alert', vars: { level: report.level, usedPercent: report.disk.usedPercent, detail } });
      }
    }
    const nearFull = await this.prisma.$queryRaw<{ id: string; organizationId: string; name: string; used: bigint; quota: bigint }[]>`
      SELECT id, "organizationId", name, "storageUsedBytes" AS used, "storageQuotaBytes" AS quota FROM "Project"
      WHERE "deletedAt" IS NULL AND "storageQuotaBytes" > 0 AND "storageUsedBytes" * 10 >= "storageQuotaBytes" * 9`;
    for (const p of nearFull) {
      if (!(await this.redis.client.set(`cm:alert:quota:${p.id}`, '1', 'EX', 86_400, 'NX'))) continue;
      const percent = Number((p.used * 1000n) / p.quota) / 10;
      const owners = await this.prisma.membership.findMany({ where: { organizationId: p.organizationId, role: { in: ['OWNER', 'ADMIN'] } } });
      await this.prisma.notification.createMany({ data: owners.map((o) => ({ userId: o.userId, organizationId: p.organizationId, projectId: p.id, type: 'quota.warning', severity: 'warning', title: `${p.name} is at ${percent}% of its storage quota`, body: `${formatBytes(Number(p.used))} of ${formatBytes(Number(p.quota))} used.`, link: '/storage' })) });
      await this.webhooks.emit(p.id, 'quota.warning', { usedBytes: Number(p.used), quotaBytes: Number(p.quota), percent });
    }
    return { level: report.level, reasons: report.reasons, nearQuota: nearFull.length };
  }

  /**
   * Purges cached copies at Cloudflare when credentials are configured. Purge-by-URL covers the
   * original and canonical derivative URLs; other variants expire through Cache-Control.
   */
  async cdnPurge(data: Record<string, unknown>) {
    if (!this.config.CLOUDFLARE_ZONE_ID || !this.config.CLOUDFLARE_API_TOKEN) return { skipped: 'Cloudflare credentials not configured' };
    const asset = await this.prisma.asset.findUnique({ where: { id: String(data.assetId) }, include: { project: true } });
    if (!asset) return { skipped: 'asset gone' };
    const files = new Set<string>();
    const withType = this.presenter.deliveryUrl(asset.project, asset);
    files.add(withType);
    files.add(withType.replace(`/${CATEGORY_URL_SEGMENT[asset.category]}/`, '/'));
    for (const t of (data.transformations as string[] | undefined) ?? []) files.add(this.presenter.deliveryUrl(asset.project, asset, t.split('|')[0]));
    const list = [...files].slice(0, 30);
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${this.config.CLOUDFLARE_ZONE_ID}/purge_cache`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.config.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: list }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Cloudflare purge failed: HTTP ${res.status}`);
    return { purged: list.length };
  }
}
