import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Systeminformation } from 'systeminformation';
import os from 'node:os';
import { QUEUE_NAMES, REDIS_KEYS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { QueueService } from '../../common/queue.service';
import { SettingsService } from '../../common/settings.service';
import { StorageService } from '../storage/storage.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { pingClamav } from '../health/health.controller';
import { callAi, createAiClient } from '../../worker/processors/ai.processor';
import { HostProbes } from './host-probes';

type ComponentStatus = 'operational' | 'degraded' | 'outage' | 'maintenance' | 'disabled';

export interface WorkerHeartbeat {
  id: string;
  hostname: string;
  pid: number;
  version: string;
  queues: string[];
  concurrency: Record<string, number>;
  activeJobs: number;
  processedJobs: number;
  failedJobs: number;
  cpuPercent: number | null;
  memoryRssBytes: number | null;
  startedAt: string;
  lastHeartbeatAt: string;
}

async function timed<T>(fn: () => Promise<T>, timeoutMs = 3000): Promise<{ ok: boolean; latencyMs: number; error?: string; value?: T }> {
  const started = Date.now();
  try {
    const value = await Promise.race([fn(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))]);
    return { ok: true, latencyMs: Date.now() - started, value };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, error: (err as Error).message };
  }
}

/** Real-time platform health: component checks, host metrics, worker heartbeats, queue depth. */
@Injectable()
export class SystemService implements OnModuleDestroy {
  private network?: { at: number; rx: number; tx: number };
  private metricsCache?: { at: number; withHost: boolean; value: Record<string, unknown> };
  private statusCache?: { at: number; value: unknown };
  private aiClient?: ReturnType<typeof createAiClient>;
  private readonly hostProbes = new HostProbes();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly analytics: AnalyticsService,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.hostProbes.close();
  }

  async workers(): Promise<(WorkerHeartbeat & { status: 'online' | 'stale' | 'offline' })[]> {
    const raw = await this.redis.client.hgetall(REDIS_KEYS.workers);
    const now = Date.now();
    const result = [];
    for (const [id, json] of Object.entries(raw)) {
      const w = JSON.parse(json) as WorkerHeartbeat;
      const age = now - new Date(w.lastHeartbeatAt).getTime();
      if (age > 24 * 3600_000) {
        await this.redis.client.hdel(REDIS_KEYS.workers, id);
        continue;
      }
      result.push({ ...w, status: age < 30_000 ? ('online' as const) : age < 120_000 ? ('stale' as const) : ('offline' as const) });
    }
    return result.sort((a, b) => a.id.localeCompare(b.id));
  }

  private async aiCapabilities(): Promise<{ ok: boolean; latencyMs: number; operations: string[]; error?: string }> {
    if (!this.config.AI_ENABLED) return { ok: false, latencyMs: 0, operations: [] };
    this.aiClient ??= createAiClient(this.config.AI_GRPC_URL);
    const r = await timed(() => callAi<{ capabilities: { name: string; enabled: boolean }[] }>(this.aiClient!, 'GetCapabilities', {}, 3000), 3500);
    return { ok: r.ok, latencyMs: r.latencyMs, error: r.error, operations: r.value?.capabilities.filter((c) => c.enabled).map((c) => c.name) ?? [] };
  }

  async status() {
    if (this.statusCache && Date.now() - this.statusCache.at < 10_000) return this.statusCache.value;
    const [maintenance, features, registration, db, redis, storage, scanner, delivery, office, workers, ai, capacity] = await Promise.all([
      this.settings.maintenance(),
      this.settings.features(),
      this.settings.registration(),
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      timed(() => this.redis.client.ping()),
      timed(() => this.storage.driver.ping()),
      this.config.MALWARE_SCAN === 'disabled' ? Promise.resolve(null) : timed(() => pingClamav(this.config.CLAMAV_HOST, this.config.CLAMAV_PORT)),
      timed(async () => {
        const res = await fetch(`${this.config.DELIVERY_INTERNAL_URL}/healthz`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }),
      this.config.GOTENBERG_URL
        ? timed(async () => {
            const res = await fetch(`${this.config.GOTENBERG_URL}/health`, { signal: AbortSignal.timeout(3000) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
          })
        : Promise.resolve(null),
      this.workers(),
      this.aiCapabilities(),
      this.storage.capacity().catch(() => null),
    ]);
    const online = workers.filter((w) => w.status === 'online');
    const consumes = (q: string) => online.some((w) => w.queues.includes(q));
    const component = (id: string, name: string, description: string, r: { ok: boolean; latencyMs: number; error?: string } | null, degradedMessage?: string) => {
      let status: ComponentStatus = r === null ? 'disabled' : r.ok ? 'operational' : 'outage';
      if (r?.ok && degradedMessage) status = 'degraded';
      return { id, name, description, status, latencyMs: r?.latencyMs ?? null, message: r && !r.ok ? (r.error ?? 'unreachable') : (degradedMessage ?? null) };
    };
    const components = [
      { id: 'api', name: 'REST API', description: 'Management and upload API', status: 'operational' as ComponentStatus, latencyMs: 0, message: null },
      component('delivery', 'Media delivery', 'Public file delivery and transformations', delivery, features.public_delivery ? undefined : 'Disabled by an administrator'),
      {
        id: 'workers',
        name: 'Processing workers',
        description: 'Scanning, image, video and document processing',
        status: (online.length === 0 ? 'outage' : QUEUE_NAMES.every(consumes) ? 'operational' : 'degraded') as ComponentStatus,
        latencyMs: null,
        message: online.length === 0 ? 'No worker is online' : QUEUE_NAMES.every(consumes) ? null : `Queues without workers: ${QUEUE_NAMES.filter((q) => !consumes(q)).join(', ')}`,
      },
      component('database', 'Database', 'PostgreSQL', db),
      component('cache', 'Cache & queues', 'Redis', redis),
      component('storage', 'Object storage', 'S3-compatible storage', storage, capacity?.level === 'critical' ? 'Storage at a critical threshold; uploads paused' : capacity?.level === 'warning' ? 'Storage usage is high' : undefined),
      component('scanner', 'Malware scanning', 'ClamAV', scanner),
      component('ai', 'AI services', 'Tagging, OCR, captions, background removal', this.config.AI_ENABLED ? ai : null),
      component('office', 'Office conversion', 'Office to PDF (Gotenberg)', office),
    ];
    if (maintenance.enabled) for (const c of components) if (c.status === 'operational') c.status = 'maintenance';
    const outages = components.filter((c) => c.status === 'outage' && ['api', 'delivery', 'database', 'cache', 'storage'].includes(c.id)).length;
    const status = maintenance.enabled ? 'maintenance' : outages >= 2 ? 'major_outage' : outages === 1 ? 'partial_outage' : components.some((c) => c.status === 'outage' || c.status === 'degraded') ? 'degraded' : 'operational';
    const value = {
      status,
      updatedAt: new Date().toISOString(),
      version: process.env.npm_package_version ?? '1.0.0',
      maintenance: { enabled: maintenance.enabled, message: maintenance.enabled ? maintenance.message : null },
      components,
      capabilities: {
        uploads: features.uploads && !capacity?.uploadsBlocked,
        transformations: features.transformations,
        videoProcessing: features.video_processing && consumes('video'),
        documentProcessing: features.document_processing && consumes('document'),
        officeConversion: !!office?.ok,
        malwareScanning: !!scanner?.ok,
        ai: features.ai && ai.ok,
        aiOperations: ai.ok ? ai.operations.filter((o) => o !== 'smart_crop') : [],
        registration: features.registration && registration.enabled && this.config.ALLOW_REGISTRATION,
        publicDelivery: features.public_delivery,
      },
    };
    this.statusCache = { at: Date.now(), value };
    return value;
  }

  /** Host metrics (CPU, memory, disks, network), process health and queue depth. */
  async metrics(canSeeHost: boolean) {
    const cached = this.metricsCache;
    if (cached && Date.now() - cached.at < 5_000 && (cached.withHost || !canSeeHost)) return canSeeHost ? cached.value : { ...cached.value, host: null };
    // Host data is only collected for callers allowed to see it.
    const [host, workers, counts, signedIn, health] = await Promise.all([
      canSeeHost ? this.hostMetrics() : null,
      this.workers(),
      this.queues.counts(),
      this.prisma.session.findMany({ where: { revokedAt: null, expiresAt: { gt: new Date() } }, distinct: ['userId'], select: { userId: true } }),
      this.healthReport(),
    ]);
    const queueTotals = Object.values(counts).reduce(
      (acc, c) => ({ waiting: acc.waiting + (c.waiting ?? 0) + (c.prioritized ?? 0), active: acc.active + (c.active ?? 0), delayed: acc.delayed + (c.delayed ?? 0), failed: acc.failed + (c.failed ?? 0) }),
      { waiting: 0, active: 0, delayed: 0, failed: 0 },
    );
    const processes = [
      { name: 'API', role: 'api' as const, instance: `${os.hostname()}:${process.pid}`, status: 'up' as const, uptimeSeconds: Math.round(process.uptime()), cpuPercent: null, memoryRssBytes: process.memoryUsage().rss, lastSeenAt: new Date().toISOString() },
      { name: 'Delivery', role: 'delivery' as const, instance: this.config.DELIVERY_INTERNAL_URL, status: health.checks.delivery?.status === 'up' ? ('up' as const) : ('down' as const), uptimeSeconds: null, cpuPercent: null, memoryRssBytes: null, lastSeenAt: health.checks.delivery?.status === 'up' ? new Date().toISOString() : null },
      ...workers.map((w) => ({ name: `Worker (${w.queues.length === QUEUE_NAMES.length ? 'all queues' : w.queues.join(', ')})`, role: 'worker' as const, instance: w.id, status: w.status === 'online' ? ('up' as const) : ('down' as const), uptimeSeconds: Math.round((Date.now() - new Date(w.startedAt).getTime()) / 1000), cpuPercent: w.cpuPercent, memoryRssBytes: w.memoryRssBytes, lastSeenAt: w.lastHeartbeatAt })),
    ];
    const value = {
      collectedAt: new Date().toISOString(),
      host,
      processes,
      signedInUsers: signedIn.length,
      queues: queueTotals,
      health,
    };
    this.metricsCache = { at: Date.now(), withHost: canSeeHost, value };
    return value;
  }

  /**
   * CPU, memory, disks and network. The probes run in a worker thread with single-flight and a
   * bounded wait (on Windows they take seconds); the last good value is reused meanwhile.
   * CPU load and network are null until their first probe completes, rather than a made-up zero.
   */
  private async hostMetrics() {
    const [load, mem, fs, net] = await Promise.all([
      this.hostProbes.get('load', null),
      this.hostProbes.get('mem', { total: os.totalmem(), active: os.totalmem() - os.freemem(), available: os.freemem() } as Systeminformation.MemData),
      this.hostProbes.get('fs', []),
      this.hostProbes.get('net', null),
    ]);
    const allocation = await this.settings.storageAllocation();
    const disks = [await this.analytics.diskUsage()];
    for (const f of fs) {
      if (!f.size || disks.some((d) => d.path === f.mount)) continue;
      const percent = Math.round(f.use * 10) / 10;
      disks.push({ path: f.mount, totalBytes: f.size, usedBytes: f.used, freeBytes: f.available, percent, status: percent >= allocation.criticalPercent ? 'critical' : percent >= allocation.warningPercent ? 'warning' : 'ok' } as never);
    }
    return {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()}`,
      uptimeSeconds: Math.round(os.uptime()),
      cpu: { cores: os.cpus().length, model: os.cpus()[0]?.model ?? 'unknown', usagePercent: load ? Math.round(load.currentLoad * 10) / 10 : null, loadAverage: os.loadavg() as [number, number, number] },
      memory: { totalBytes: mem.total, usedBytes: mem.active, freeBytes: mem.available, percent: Math.round((mem.active / mem.total) * 1000) / 10 },
      disks,
      network: net ? this.networkRates(net) : null,
    };
  }

  private networkRates(net: Systeminformation.NetworkStatsData[]) {
    const rx = net.reduce((s, n) => s + (n.rx_bytes ?? 0), 0);
    const tx = net.reduce((s, n) => s + (n.tx_bytes ?? 0), 0);
    const now = Date.now();
    let rxRate = net.reduce((s, n) => s + Math.max(0, n.rx_sec ?? 0), 0);
    let txRate = net.reduce((s, n) => s + Math.max(0, n.tx_sec ?? 0), 0);
    if (this.network && now > this.network.at && (!rxRate || !txRate)) {
      rxRate = Math.max(0, (rx - this.network.rx) / ((now - this.network.at) / 1000));
      txRate = Math.max(0, (tx - this.network.tx) / ((now - this.network.at) / 1000));
    }
    this.network = { at: now, rx, tx };
    return { rxBytesPerSec: Math.round(rxRate), txBytesPerSec: Math.round(txRate), rxTotalBytes: rx, txTotalBytes: tx };
  }

  async healthReport() {
    const [db, redis, storage, delivery] = await Promise.all([
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      timed(() => this.redis.client.ping()),
      timed(() => this.storage.driver.ping()),
      timed(async () => {
        const res = await fetch(`${this.config.DELIVERY_INTERNAL_URL}/healthz`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }),
    ]);
    const check = (r: { ok: boolean; latencyMs: number; error?: string }) => ({ status: r.ok ? ('up' as const) : ('down' as const), latencyMs: r.latencyMs, message: r.error ?? null });
    const checks = { database: check(db), redis: check(redis), storage: check(storage), delivery: check(delivery) };
    const down = Object.values(checks).filter((c) => c.status === 'down').length;
    return { status: down === 0 ? ('ok' as const) : db.ok && redis.ok ? ('degraded' as const) : ('down' as const), version: process.env.npm_package_version ?? '1.0.0', uptimeSeconds: Math.round(process.uptime()), checks };
  }
}
