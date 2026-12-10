import { Injectable, Logger } from '@nestjs/common';
import { QUEUES, WebhookEvent } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { QueueService } from '../../common/queue.service';
import { uuidv7 } from '../../common/uuid';

/** Fans an event out to every active webhook of the project subscribed to it. */
@Injectable()
export class WebhookEmitter {
  private readonly logger = new Logger(WebhookEmitter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
  ) {}

  async emit(projectId: string, event: WebhookEvent, data: Record<string, unknown>): Promise<void> {
    try {
      const hooks = await this.prisma.webhook.findMany({ where: { projectId, active: true, events: { has: event } }, select: { id: true } });
      if (hooks.length === 0) return;
      const payload = { id: uuidv7(), event, createdAt: new Date().toISOString(), projectId, data };
      for (const hook of hooks) {
        await this.queues.dispatch(QUEUES.webhook, 'deliver', { webhookId: hook.id, payload }, { attempts: 8, backoff: { type: 'exponential', delay: 15_000 } });
      }
    } catch (err) {
      this.logger.warn(`Webhook emit ${event} failed: ${(err as Error).message}`);
    }
  }
}
