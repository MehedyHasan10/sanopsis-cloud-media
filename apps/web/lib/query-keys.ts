/**
 * TanStack Query key factories. Keys are hierarchical so that invalidating a prefix
 * (e.g. `qk.assets.all(projectId)`) refreshes every list/detail beneath it.
 */
export const qk = {
  account: {
    me: ['account'] as const,
    twoFactor: ['account', '2fa'] as const,
    sessions: ['account', 'sessions'] as const,
    devices: ['account', 'devices'] as const,
    loginHistory: (page: number, pageSize: number) => ['account', 'login-history', page, pageSize] as const,
  },
  organizations: {
    all: ['organizations'] as const,
    detail: (id: string) => ['organizations', id] as const,
    members: (id: string) => ['organizations', id, 'members'] as const,
    invitations: (id: string) => ['organizations', id, 'invitations'] as const,
  },
  projects: {
    all: ['projects'] as const,
    list: (organizationId: string | null) => ['projects', 'list', organizationId] as const,
    detail: (id: string) => ['projects', 'detail', id] as const,
    members: (id: string) => ['projects', 'detail', id, 'members'] as const,
  },
  assets: {
    all: (projectId: string | null) => ['assets', projectId] as const,
    list: (projectId: string | null, params: Record<string, unknown>) => ['assets', projectId, 'list', params] as const,
    detail: (id: string) => ['asset', id] as const,
    sub: (id: string, part: string, params?: unknown) => (params === undefined ? (['asset', id, part] as const) : (['asset', id, part, params] as const)),
    duplicates: (projectId: string | null) => ['assets', projectId, 'duplicates'] as const,
    tags: (projectId: string | null) => ['assets', projectId, 'tags'] as const,
  },
  folders: {
    all: (projectId: string | null) => ['folders', projectId] as const,
    list: (projectId: string | null, parentId?: string | null) => ['folders', projectId, parentId ?? 'all'] as const,
  },
  jobs: {
    all: (projectId: string | null) => ['jobs', projectId] as const,
    list: (projectId: string | null, params: Record<string, unknown>) => ['jobs', projectId, 'list', params] as const,
    detail: (id: string) => ['job', id] as const,
  },
  presets: (projectId: string | null) => ['upload-presets', projectId] as const,
  transformations: (projectId: string | null) => ['transformations', projectId] as const,
  webhooks: {
    all: (projectId: string | null) => ['webhooks', projectId] as const,
    deliveries: (id: string, params?: unknown) => ['webhook', id, 'deliveries', params ?? null] as const,
  },
  keys: {
    all: (projectId: string | null) => ['keys', projectId] as const,
    logs: (projectId: string | null, params: Record<string, unknown>) => ['keys', projectId, 'logs', params] as const,
  },
  usage: (scope: Record<string, unknown>) => ['usage', scope] as const,
  analytics: (kind: string, params: Record<string, unknown>) => ['analytics', kind, params] as const,
  dashboard: (params: Record<string, unknown>) => ['dashboard', params] as const,
  auditLogs: (params: Record<string, unknown>) => ['audit-logs', params] as const,
  notifications: {
    all: ['notifications'] as const,
    list: (params: Record<string, unknown>) => ['notifications', params] as const,
  },
  search: (q: string, organizationId: string | null) => ['search', organizationId, q] as const,
  system: {
    status: ['system', 'status'] as const,
    metrics: ['system', 'metrics'] as const,
    health: ['system', 'health'] as const,
  },
  admin: {
    root: ['admin'] as const,
    section: (section: string, params?: unknown) => (params === undefined ? (['admin', section] as const) : (['admin', section, params] as const)),
  },
};
