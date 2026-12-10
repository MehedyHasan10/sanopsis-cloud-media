import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, UnrecoverableError, Worker } from 'bullmq';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { QUEUE_NAMES, QueueName, QUEUES, REDIS_KEYS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../config/config';
import { PrismaService } from '../common/prisma.service';
import { RedisService } from '../common/redis.service';
import { QueueService } from '../common/queue.service';
import { UsageCounterService } from '../common/usage-counter';
import { SettingsService } from '../common/settings.service';
import { MetricsService } from '../common/metrics.service';
import { defaultQueueConcurrency, detectResources } from '../common/resources';
import { WebhookEmitter } from '../modules/webhooks/webhook-emitter';
import { JobContext, JobHandler, PermanentJobError } from './job-types';
import { ScanProcessor } from './processors/scan.processor';
import { MediaProcessor } from './processors/media.processor';
import { NotifyProcessor } from './processors/notify.processor';
import { MaintenanceProcessor } from './processors/maintenance.processor';
import { AiProcessor } from './processors/ai.processor';
import { BackupProcessor } from './processors/backup.processor';
import type { Prisma } from '../generated/prisma/client';

@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name);
  private readonly workers: Worker[] = [];
  private readonly handlers: Record<string, JobHandler>;
  private readonly controllers = new Map<string, AbortController>();
  readonly id = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private heartbeat?: NodeJS.Timeout;
  private cancelWatcher?: NodeJS.Timeout;
  private readonly startedAt = new Date().toISOString();
  private queues: QueueName[] = [];
  private concurrency: Record<string, number> = {};
  private processed = 0;
  private failed = 0;
  private lastBeat = { at: Date.now(), cpu: 0 };

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queueService: QueueService,
    private readonly usage: UsageCounterService,
    private readonly metrics: MetricsService,
    private readonly webhooks: WebhookEmitter,
    private readonly settings: SettingsService,
    scan: ScanProcessor,
    media: MediaProcessor,
    notify: NotifyProcessor,
    maintenance: MaintenanceProcessor,
    ai: AiProcessor,
    backup: BackupProcessor,
  ) {
    this.handlers = {
      scan: (d, c) => scan.scan(d, c),
      'image.process': (d, c) => media.processImage(d, c),
      'image.eager': (d, c) => media.processImage(d, c),
      'video.process': (d, c) => media.processVideo(d, c),
      'video.transcode': (d, c) => media.transcode(d, c),
      'video.hls': (d, c) => media.hls(d, c),
      'video.thumbnails': (d, c) => media.thumbnails(d, c),
      'video.extract_audio': (d, c) => media.extractAudio(d, c),
      'audio.process': (d) => media.processAudio(d),
      'audio.convert': (d, c) => media.convertAudio(d, c),
      'document.process': (d, c) => media.processDocument(d, c),
      'document.compress': (d, c) => media.compressDocument(d, c),
      'document.pages': (d, c) => media.pdfPages(d, c),
      'document.convert': (d) => media.convertDocument(d),
      'ai.analyze': (d, c) => ai.analyze(d, c),
      'ai.remove_background': (d) => ai.removeBackground(d),
      'maintenance.rollup': () => maintenance.rollup(),
      'maintenance.cleanup': () => maintenance.cleanup(),
      'maintenance.storage': () => maintenance.storageCheck(),
      'maintenance.backup': (d, c) => backup.backup(d, c),
      'maintenance.restore': (d, c) => backup.restore(d, c),
      'maintenance.verify_backup': (d) => backup.verify(d),
      'cdn.purge': (d) => maintenance.cdnPurge(d),
      deliver: (d, c) => notify.webhook(d, c.job.attemptsMade + 1),
    };
    // Email jobs are named after their template (see MailService).
    for (const template of ['verify-email', 'reset-password', 'confirm-email-change', 'password-changed', 'two-factor-changed', 'invitation', 'storage-alert', 'test']) {
      this.handlers[template] = (d) => notify.email(d);
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    const resources = detectResources();
    const defaults = defaultQueueConcurrency(resources);
    this.queues = this.config.WORKER_QUEUES === 'all' ? [...QUEUE_NAMES] : (this.config.WORKER_QUEUES.split(',').map((q) => q.trim()).filter((q) => (QUEUE_NAMES as readonly string[]).includes(q)) as QueueName[]);
    for (const name of this.queues) {
      const envKey = `WORKER_CONCURRENCY_${name.toUpperCase()}`;
      const override = Number(process.env[envKey]);
      const concurrency = Number.isInteger(override) && override > 0 ? override : defaults[name] ?? 1;
      this.concurrency[name] = concurrency;
      const worker = new Worker(name, (job) => this.run(name, job), {
        connection: this.redis.bullConnection(),
        prefix: 'cm',
        concurrency,
        lockDuration: name === 'video' || name === 'document' ? 300_000 : 60_000,
        maxStalledCount: 2,
      });
      worker.on('failed', (job, err) => this.logger.warn(`${name}:${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`));
      worker.on('error', (err) => this.logger.error(`Worker ${name} error: ${err.message}`));
      this.workers.push(worker);
    }
    this.logger.log(`Worker ${this.id} on queues [${this.queues.join(', ')}] — ${resources.cpus} CPUs, ${(resources.memoryBytes / 1024 ** 3).toFixed(1)} GiB (${resources.source}); concurrency ${JSON.stringify(this.concurrency)}`);
    await this.schedule();
    await this.beat();
    this.heartbeat = setInterval(() => void this.beat(), 10_000);
    this.cancelWatcher = setInterval(() => void this.checkCancellations(), 3_000);
  }

  /** Recurring maintenance jobs (idempotent upserts; safe with several worker instances). */
  private async schedule(): Promise<void> {
    if (!this.queues.includes(QUEUES.maintenance)) return;
    const queue = this.queueService.queue(QUEUES.maintenance);
    // Schedulers persist in Redis across deploys; drop ones a previous release created but this one no longer handles.
    const known = new Set(['rollup', 'storage', 'cleanup', 'backup']);
    for (const scheduler of await queue.getJobSchedulers(0, -1)) {
      if (known.has(scheduler.key)) continue;
      await queue.removeJobScheduler(scheduler.key);
      this.logger.log(`Removed obsolete job scheduler "${scheduler.key}" (${scheduler.name})`);
    }
    await queue.upsertJobScheduler('rollup', { every: 60_000 }, { name: 'maintenance.rollup', data: {}, opts: { removeOnComplete: 50, removeOnFail: 50 } });
    await queue.upsertJobScheduler('storage', { every: 5 * 60_000 }, { name: 'maintenance.storage', data: {}, opts: { removeOnComplete: 20, removeOnFail: 50 } });
    await queue.upsertJobScheduler('cleanup', { every: 60 * 60_000 }, { name: 'maintenance.cleanup', data: {}, opts: { removeOnComplete: 20, removeOnFail: 50 } });
    await this.syncBackupSchedule();
    this.settings.onChange('backup', () => void this.syncBackupSchedule().catch((e) => this.logger.error(`Backup schedule: ${(e as Error).message}`)));
  }

  /** Mirrors the admin backup setting (cron, UTC) into a BullMQ job scheduler. */
  private async syncBackupSchedule(): Promise<void> {
    const queue = this.queueService.queue(QUEUES.maintenance);
    const backup = await this.settings.backup();
    if (!backup.enabled) {
      await queue.removeJobScheduler('backup');
      return;
    }
    await queue.upsertJobScheduler('backup', { pattern: backup.schedule, tz: 'UTC' }, { name: 'maintenance.backup', data: { kind: backup.kind, trigger: 'scheduled' }, opts: { attempts: 1, removeOnComplete: 50, removeOnFail: 50 } });
  }

  private async beat(): Promise<void> {
    const now = Date.now();
    const usage = process.cpuUsage();
    const elapsedMicros = (now - this.lastBeat.at) * 1000;
    const cpuPercent = elapsedMicros > 0 ? Math.round(((usage.user + usage.system - this.lastBeat.cpu) / elapsedMicros) * 1000) / 10 : null;
    this.lastBeat = { at: now, cpu: usage.user + usage.system };
    await this.redis.client.hset(
      REDIS_KEYS.workers,
      this.id,
      JSON.stringify({
        id: this.id,
        hostname: hostname(),
        pid: process.pid,
        version: process.env.npm_package_version ?? '1.0.0',
        queues: this.queues,
        concurrency: this.concurrency,
        activeJobs: this.controllers.size,
        processedJobs: this.processed,
        failedJobs: this.failed,
        cpuPercent,
        memoryRssBytes: process.memoryUsage().rss,
        startedAt: this.startedAt,
        lastHeartbeatAt: new Date(now).toISOString(),
      }),
    );
  }

  /** Jobs cancelled from the API are flagged in Redis; abort their running processes. */
  private async checkCancellations(): Promise<void> {
    if (this.controllers.size === 0) return;
    const ids = [...this.controllers.keys()];
    const flags = await this.redis.client.mget(ids.map((id) => `cm:cancel:${id}`));
    ids.forEach((id, i) => {
      if (flags[i]) this.controllers.get(id)?.abort();
    });
  }

  private async run(queue: QueueName, job: Job): Promise<unknown> {
    const resolved: JobHandler | undefined = this.handlers[job.name];
    const trackingId = typeof job.data?.trackingId === 'string' ? (job.data.trackingId as string) : undefined;
    const started = Date.now();
    const controller = new AbortController();
    const key = trackingId ?? String(job.id);
    this.controllers.set(key, controller);
    let lastProgress = -1;
    let lastWrite = 0;
    const ctx: JobContext = {
      job,
      trackingId,
      signal: controller.signal,
      progress: async (percent: number) => {
        const p = Math.max(0, Math.min(100, Math.round(percent)));
        if (p === lastProgress || Date.now() - lastWrite < 1000) return;
        lastProgress = p;
        lastWrite = Date.now();
        await job.updateProgress(p).catch(() => undefined);
        if (trackingId) await this.prisma.processingJob.update({ where: { id: trackingId }, data: { progress: p } }).catch(() => undefined);
      },
    };
    if (trackingId) {
      const row = await this.prisma.processingJob.findUnique({ where: { id: trackingId } });
      if (row?.status === 'CANCELLED') return { cancelled: true };
      await this.prisma.processingJob.update({ where: { id: trackingId }, data: { status: 'ACTIVE', startedAt: row?.startedAt ?? new Date(), attempts: { increment: 1 }, error: null } }).catch(() => undefined);
    }
    try {
      if (!resolved) throw new PermanentJobError(`No handler for job type "${job.name}" on queue "${queue}"`);
      const result = (await resolved(job.data as Record<string, unknown>, ctx)) ?? {};
      const durationMs = Date.now() - started;
      this.metrics.jobDuration.labels(queue, job.name, 'completed').observe(durationMs / 1000);
      this.processed++;
      if (trackingId) {
        const row = await this.prisma.processingJob.update({ where: { id: trackingId }, data: { status: 'COMPLETED', progress: 100, result: result as Prisma.InputJsonValue, finishedAt: new Date(), durationMs } });
        if (row.projectId) {
          await this.usage.increment(row.projectId, { processingJobs: 1, processingMs: durationMs });
          if (!['scan', 'image.process'].includes(row.type)) await this.webhooks.emit(row.projectId, 'job.completed', { jobId: row.id, type: row.type, assetId: row.assetId, result });
        }
      }
      return result;
    } catch (err) {
      const durationMs = Date.now() - started;
      const permanent = err instanceof PermanentJobError || controller.signal.aborted;
      const finalAttempt = permanent || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      this.metrics.jobDuration.labels(queue, job.name, finalAttempt ? 'failed' : 'retry').observe(durationMs / 1000);
      if (finalAttempt) this.failed++;
      const message = controller.signal.aborted ? 'Cancelled' : (err as Error).message.slice(0, 2000);
      if (trackingId) {
        const row = await this.prisma.processingJob
          .update({ where: { id: trackingId }, data: finalAttempt ? { status: controller.signal.aborted ? 'CANCELLED' : 'FAILED', error: message, finishedAt: new Date(), durationMs } : { status: 'QUEUED', error: message } })
          .catch(() => null);
        if (finalAttempt && row?.projectId && !controller.signal.aborted) {
          await this.usage.increment(row.projectId, { processingJobs: 1, failedJobs: 1, processingMs: durationMs });
          await this.webhooks.emit(row.projectId, 'job.failed', { jobId: row.id, type: row.type, assetId: row.assetId, error: message });
          if (row.type === 'scan' && row.assetId) {
            // The scan could not complete: keep the file inaccessible and mark it failed.
            await this.prisma.asset.updateMany({ where: { id: row.assetId, status: 'SCANNING' }, data: { status: 'FAILED' } });
          }
        }
      }
      if (permanent) throw new UnrecoverableError(message);
      throw err;
    } finally {
      this.controllers.delete(key);
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.heartbeat);
    clearInterval(this.cancelWatcher);
    await Promise.allSettled(this.workers.map((w) => w.close()));
    await this.redis.client.hdel(REDIS_KEYS.workers, this.id).catch(() => undefined);
  }
}
