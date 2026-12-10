import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { JobDto, Paginated, QueueName } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { QueueService } from '../../common/queue.service';
import { RedisService } from '../../common/redis.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../access/access.service';
import { isSuperAdmin, Principal } from '../auth/principal';
import type { JobStatus, ProcessingJob, Prisma } from '../../generated/prisma/client';

export function toJobDto(job: ProcessingJob): JobDto {
  return {
    id: job.id,
    projectId: job.projectId,
    assetId: job.assetId,
    type: job.type,
    queue: job.queue,
    status: job.status,
    progress: job.progress,
    params: (job.params as Record<string, unknown>) ?? {},
    result: (job.result as Record<string, unknown> | null) ?? null,
    error: job.error,
    attempts: job.attempts,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    durationMs: job.durationMs,
  };
}

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
    private readonly redis: RedisService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async owned(principal: Principal, id: string, permission: 'jobs:read' | 'jobs:manage'): Promise<ProcessingJob> {
    const job = await this.prisma.processingJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Job not found');
    if (job.projectId) await this.access.project(principal, job.projectId, permission).catch((err: unknown) => Promise.reject(err instanceof NotFoundException ? new NotFoundException('Job not found') : err));
    else if (!isSuperAdmin(principal)) throw new NotFoundException('Job not found');
    return job;
  }

  async get(principal: Principal, id: string): Promise<JobDto> {
    return toJobDto(await this.owned(principal, id, 'jobs:read'));
  }

  async list(principal: Principal, projectId: string, query: { status?: JobStatus; type?: string; assetId?: string; page: number; pageSize: number }): Promise<Paginated<JobDto>> {
    await this.access.project(principal, projectId, 'jobs:read');
    const where: Prisma.ProcessingJobWhereInput = { projectId, ...(query.status ? { status: query.status } : {}), ...(query.type ? { type: query.type } : {}), ...(query.assetId ? { assetId: query.assetId } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.processingJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.processingJob.count({ where }),
    ]);
    return { items: rows.map(toJobDto), total, page: query.page, pageSize: query.pageSize, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  }

  async retry(principal: Principal, id: string): Promise<JobDto> {
    const job = await this.owned(principal, id, 'jobs:manage');
    if (job.status !== 'FAILED' && job.status !== 'CANCELLED') throw new BadRequestException('Only failed or cancelled jobs can be retried');
    const queue = this.queues.queue(job.queue as QueueName);
    const existing = await queue.getJob(id);
    await this.prisma.processingJob.update({ where: { id }, data: { status: 'QUEUED', error: null, progress: 0, finishedAt: null } });
    await this.redis.client.del(`cm:cancel:${id}`);
    if (existing && (await existing.isFailed())) await existing.retry('failed');
    else {
      if (existing) await existing.remove().catch(() => undefined);
      await queue.add(job.type, { trackingId: id, ...(job.params as object) }, { jobId: id });
    }
    await this.audit.record({ category: 'DATA', action: 'job.retried', projectId: job.projectId, targetType: 'job', targetId: id });
    return toJobDto(await this.prisma.processingJob.findUniqueOrThrow({ where: { id } }));
  }

  async cancel(principal: Principal, id: string): Promise<JobDto> {
    const job = await this.owned(principal, id, 'jobs:manage');
    if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') throw new BadRequestException(`The job is already ${job.status.toLowerCase()}`);
    const bull = await this.queues.queue(job.queue as QueueName).getJob(id);
    if (bull && ((await bull.isWaiting()) || (await bull.isDelayed()))) await bull.remove().catch(() => undefined);
    // Running jobs observe this flag and abort their child processes.
    await this.redis.client.set(`cm:cancel:${id}`, '1', 'EX', 3600);
    await this.prisma.processingJob.update({ where: { id }, data: { status: 'CANCELLED', finishedAt: new Date(), error: 'Cancelled' } });
    await this.audit.record({ category: 'DATA', action: 'job.cancelled', projectId: job.projectId, targetType: 'job', targetId: id });
    return toJobDto(await this.prisma.processingJob.findUniqueOrThrow({ where: { id } }));
  }
}
