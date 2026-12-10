/** Common REST endpoints (docs/API.md) offered by the API console's endpoint picker. */

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface ConsoleEndpoint {
  group: string;
  method: HttpMethod;
  /** Path relative to /api/v1; `:name` segments become path parameters. */
  path: string;
  description: string;
  /** Extra query parameters to prefill (projectId is always prefilled). */
  query?: Record<string, string>;
  /** JSON body template. */
  body?: unknown;
}

export const CONSOLE_ENDPOINTS: readonly ConsoleEndpoint[] = [
  // Assets
  { group: 'Assets', method: 'GET', path: '/assets', description: 'List and search assets', query: { q: '', category: '', page: '1', pageSize: '24', sort: 'createdAt', order: 'desc' } },
  { group: 'Assets', method: 'GET', path: '/assets/:id', description: 'Get an asset' },
  { group: 'Assets', method: 'PATCH', path: '/assets/:id', description: 'Update metadata, rename, move', body: { title: 'New title', tags: ['example'] } },
  { group: 'Assets', method: 'DELETE', path: '/assets/:id', description: 'Move to the recycle bin' },
  { group: 'Assets', method: 'POST', path: '/assets/:id/restore', description: 'Restore from the recycle bin' },
  { group: 'Assets', method: 'POST', path: '/assets/:id/publish', description: 'Make public' },
  { group: 'Assets', method: 'POST', path: '/assets/:id/unpublish', description: 'Make private and purge caches' },
  { group: 'Assets', method: 'POST', path: '/assets/:id/transform', description: 'Render a transformation', body: { transformation: 'c_fill,w_400,h_400' } },
  { group: 'Assets', method: 'POST', path: '/assets/:id/signed-url', description: 'Create a signed URL', body: { expiresIn: 3600 } },
  { group: 'Assets', method: 'POST', path: '/assets/:id/share', description: 'Create a share link', body: { expiresIn: 86400, allowDownload: true } },
  { group: 'Assets', method: 'GET', path: '/assets/:id/shares', description: 'List share links' },
  { group: 'Assets', method: 'GET', path: '/assets/:id/versions', description: 'Version history' },
  { group: 'Assets', method: 'GET', path: '/assets/:id/derivatives', description: 'Generated derivatives' },
  { group: 'Assets', method: 'GET', path: '/assets/:id/embed', description: 'Embed codes' },
  { group: 'Assets', method: 'GET', path: '/assets/:id/similar', description: 'Visually similar assets' },
  { group: 'Assets', method: 'POST', path: '/assets/:id/copy', description: 'Copy an asset', body: {} },
  { group: 'Assets', method: 'POST', path: '/assets/:id/ai', description: 'Run AI analysis', body: { operations: ['tag', 'caption'] } },
  { group: 'Assets', method: 'GET', path: '/assets/duplicates', description: 'Duplicate groups (same SHA-256)' },
  { group: 'Assets', method: 'POST', path: '/assets/bulk', description: 'Bulk action', body: { action: 'tag', ids: [], tags: ['example'] } },
  { group: 'Assets', method: 'GET', path: '/tags', description: 'Tags with counts' },
  // Folders
  { group: 'Folders', method: 'GET', path: '/folders', description: 'List folders', query: { parentId: 'root' } },
  { group: 'Folders', method: 'POST', path: '/folders', description: 'Create a folder', body: { name: 'new-folder' } },
  { group: 'Folders', method: 'PATCH', path: '/folders/:id', description: 'Rename or move a folder', body: { name: 'renamed' } },
  { group: 'Folders', method: 'DELETE', path: '/folders/:id', description: 'Delete a folder' },
  // Uploads
  { group: 'Uploads', method: 'POST', path: '/upload/presigned', description: 'Browser upload token', body: { folder: 'uploads', maxBytes: 10485760, expiresIn: 600 } },
  { group: 'Uploads', method: 'GET', path: '/upload/sessions/:id', description: 'Resumable upload session' },
  // Jobs
  { group: 'Jobs', method: 'GET', path: '/jobs', description: 'Processing jobs', query: { status: '', type: '' } },
  { group: 'Jobs', method: 'GET', path: '/jobs/:id', description: 'Get a job' },
  { group: 'Jobs', method: 'POST', path: '/jobs/:id/retry', description: 'Retry a failed job' },
  { group: 'Jobs', method: 'POST', path: '/jobs/:id/cancel', description: 'Cancel a job' },
  // Presets, transformations, webhooks, keys
  { group: 'Configuration', method: 'GET', path: '/upload-presets', description: 'Upload presets' },
  { group: 'Configuration', method: 'GET', path: '/transformations', description: 'Named transformations' },
  { group: 'Configuration', method: 'POST', path: '/transformations', description: 'Create a named transformation', body: { name: 'thumbnail', transformation: 'c_fill,w_200,h_200' } },
  { group: 'Configuration', method: 'GET', path: '/webhooks', description: 'Webhook endpoints' },
  { group: 'Configuration', method: 'GET', path: '/webhooks/:id/deliveries', description: 'Webhook delivery log' },
  { group: 'Configuration', method: 'GET', path: '/keys', description: 'API keys' },
  { group: 'Configuration', method: 'GET', path: '/keys/logs', description: 'API request log', query: { status: '' } },
  // Usage & analytics
  { group: 'Usage & analytics', method: 'GET', path: '/usage', description: 'Storage, bandwidth and quotas' },
  { group: 'Usage & analytics', method: 'GET', path: '/analytics/timeseries', description: 'Usage time series', query: { from: '', to: '', interval: 'day' } },
  { group: 'Usage & analytics', method: 'GET', path: '/analytics/top-assets', description: 'Most requested assets' },
  { group: 'Usage & analytics', method: 'GET', path: '/analytics/formats', description: 'Format distribution' },
  // Account & workspace
  { group: 'Account & workspace', method: 'GET', path: '/projects', description: 'Accessible projects' },
  { group: 'Account & workspace', method: 'GET', path: '/projects/:id', description: 'Get a project' },
  { group: 'Account & workspace', method: 'GET', path: '/organizations', description: 'Your organizations' },
  { group: 'Account & workspace', method: 'GET', path: '/account', description: 'Your account' },
  { group: 'Account & workspace', method: 'GET', path: '/notifications', description: 'Notifications' },
  { group: 'Account & workspace', method: 'GET', path: '/search', description: 'Global search', query: { q: '' } },
  { group: 'Account & workspace', method: 'GET', path: '/audit-logs', description: 'Audit log' },
  // System
  { group: 'System', method: 'GET', path: '/health', description: 'Health check' },
  { group: 'System', method: 'GET', path: '/system/status', description: 'Component status' },
];

export const METHOD_CLASS: Record<HttpMethod, string> = {
  GET: 'text-info',
  POST: 'text-success',
  PUT: 'text-warning',
  PATCH: 'text-warning',
  DELETE: 'text-destructive',
};
