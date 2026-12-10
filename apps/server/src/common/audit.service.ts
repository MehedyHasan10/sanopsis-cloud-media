import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { currentContext } from './request-context';
import { actorOf, Principal } from '../modules/auth/principal';
import type { AuditCategory, Prisma } from '../generated/prisma/client';

export interface AuditEntry {
  category: AuditCategory;
  action: string;
  organizationId?: string | null;
  projectId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  /** Defaults to the principal of the current request. */
  principal?: Principal;
  actorEmail?: string;
}

/**
 * Append-only audit trail. Request metadata (IP, user agent, request id, actor) is taken from
 * the request context automatically. Audit failures are logged but never break the operation.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    const ctx = currentContext();
    const actor = actorOf(entry.principal ?? ctx?.principal);
    try {
      await this.prisma.auditLog.create({
        data: {
          category: entry.category,
          action: entry.action,
          organizationId: entry.organizationId ?? null,
          projectId: entry.projectId ?? null,
          targetType: entry.targetType,
          targetId: entry.targetId,
          metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
          actorUserId: actor.actorUserId,
          actorApiKeyId: actor.actorApiKeyId,
          actorEmail: entry.actorEmail ?? actor.actorEmail,
          ip: ctx?.ip,
          userAgent: ctx?.userAgent,
          requestId: ctx?.requestId,
        },
      });
    } catch (err) {
      this.logger.error(`Failed to write audit entry ${entry.action}: ${(err as Error).message}`);
    }
  }
}
