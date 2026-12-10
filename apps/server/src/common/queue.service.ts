import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import { QUEUE_NAMES, QueueName } from '@cloudmedia/shared';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';
import type { Prisma, ProcessingJob } from '../generated/prisma/client';

export interface EnqueueMeta {
  projectId?: string | null;
  assetId?: string | null;
  createdById?: string | null;
  priority?: number;
  delay?: number;
  attempts?: number;
}

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 2_000 },
  removeOnFail: { age: 14 * 24 * 3600, count: 10_000 },
};

/**
 * Producer side of the BullMQ queues. User-visible work is mirrored in ProcessingJob rows
 * (status, progress, result) so it can be queried via GET /api/v1/jobs/:id and the dashboard.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly queues = new Map<QueueName, Queue>();

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.redis.bullConnection(), defaultJobOptions: DEFAULT_JOB_OPTIONS, prefix: 'cm' });
      queue.on('error', (err) => this.logger.warn(`Queue ${name} error: ${err.message}`));
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** Enqueues tracked work: creates a ProcessingJob row whose id is also the BullMQ job id. */
  async enqueue(queue: QueueName, type: string, params: Record<string, unknown>, meta: EnqueueMeta = {}): Promise<ProcessingJob> {
    const job = await this.prisma.processingJob.create({
      data: {
        type,
        queue,
        params: params as Prisma.InputJsonValue,
        projectId: meta.projectId ?? null,
        assetId: meta.assetId ?? null,
        createdById: meta.createdById ?? null,
      },
    });
    // The tracking id always refers to this row, even if params were copied from another job.
    await this.queue(queue).add(type, { ...params, trackingId: job.id }, {
      jobId: job.id,
      priority: meta.priority,
      delay: meta.delay,
      attempts: meta.attempts ?? DEFAULT_JOB_OPTIONS.attempts,
    });
    return this.prisma.processingJob.update({ where: { id: job.id }, data: { bullJobId: job.id } });
  }

  /** Enqueues internal, untracked work (emails, webhooks, maintenance). */
  async dispatch(queue: QueueName, type: string, data: Record<string, unknown>, options: JobsOptions = {}): Promise<void> {
    await this.queue(queue).add(type, data, options);
  }

  /** Polls a tracked job until it reaches a terminal state or the timeout elapses. */
  async waitFor(jobId: string, timeoutMs: number): Promise<ProcessingJob | null> {
    const deadline = Date.now() + timeoutMs;
    let delay = 100;
    while (Date.now() < deadline) {
      const job = await this.prisma.processingJob.findUnique({ where: { id: jobId } });
      if (!job || job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') return job;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(1_000, delay * 1.5);
    }
    return this.prisma.processingJob.findUnique({ where: { id: jobId } });
  }

  async counts(): Promise<Record<string, Record<string, number>>> {
    const result: Record<string, Record<string, number>> = {};
    for (const name of QUEUE_NAMES) {
      result[name] = await this.queue(name).getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed', 'paused', 'prioritized');
    }
    return result;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.queues.values()].map((q) => q.close()));
  }
}
