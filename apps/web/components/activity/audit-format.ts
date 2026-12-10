import type { AuditLogDto } from '@cloudmedia/shared';

export type AuditCategory = AuditLogDto['category'];

export const AUDIT_CATEGORIES: readonly AuditCategory[] = ['AUTH', 'SECURITY', 'DATA', 'ADMIN', 'SYSTEM'];

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  AUTH: 'Authentication',
  SECURITY: 'Security',
  DATA: 'Data',
  ADMIN: 'Administration',
  SYSTEM: 'System',
};

export const AUDIT_CATEGORY_VARIANTS: Record<AuditCategory, 'info' | 'warning' | 'secondary' | 'default' | 'muted'> = {
  AUTH: 'info',
  SECURITY: 'warning',
  DATA: 'secondary',
  ADMIN: 'default',
  SYSTEM: 'muted',
};

/** "asset.bulk_delete" → "Asset bulk delete", "auth.login.failed" → "Auth login failed". */
export function humanizeAction(action: string): string {
  const words = action
    .split(/[._:/\-\s]+/)
    .filter(Boolean)
    .join(' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

/** Who performed the action: user email, API key or the system. */
export function actorLabel(log: AuditLogDto): string {
  if (log.actor.email) return log.actor.email;
  if (log.actor.apiKeyId) return `API key ${log.actor.apiKeyId}`;
  if (log.actor.userId) return `User ${log.actor.userId}`;
  return 'System';
}

/** "Asset 3f2a…" style target description (null when the event has no target). */
export function targetLabel(log: AuditLogDto): string | null {
  if (!log.targetType && !log.targetId) return null;
  const type = log.targetType ? humanizeAction(log.targetType) : 'Target';
  return log.targetId ? `${type} ${shortId(log.targetId)}` : type;
}

export function shortId(id: string, length = 8): string {
  return id.length > length + 1 ? `${id.slice(0, length)}…` : id;
}
