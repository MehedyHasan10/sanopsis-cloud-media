import type { AuditLogDto } from '@cloudmedia/shared';
import type { AuditLog } from '../../generated/prisma/client';

export function toAuditDto(a: AuditLog): AuditLogDto {
  return {
    id: a.id,
    category: a.category,
    action: a.action,
    organizationId: a.organizationId,
    projectId: a.projectId,
    actor: { userId: a.actorUserId, apiKeyId: a.actorApiKeyId, email: a.actorEmail },
    targetType: a.targetType,
    targetId: a.targetId,
    ip: a.ip,
    userAgent: a.userAgent,
    requestId: a.requestId,
    metadata: (a.metadata as Record<string, unknown>) ?? {},
    createdAt: a.createdAt.toISOString(),
  };
}
