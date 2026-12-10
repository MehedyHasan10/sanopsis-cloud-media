import type { ApiKeyDto, ApiKeyScope, ApiKeyWithSecretDto } from '@cloudmedia/shared';

export const SCOPE_DESCRIPTIONS: Record<ApiKeyScope, string> = {
  'assets:read': 'List, search and download assets, folders and tags',
  'assets:write': 'Update metadata, rename, move and copy assets; manage folders',
  'assets:delete': 'Move assets to the recycle bin and purge them',
  'assets:publish': 'Publish or unpublish assets and create share links',
  upload: 'Upload files and issue browser upload tokens',
  transform: 'Render transformations and create signed URLs',
  'analytics:read': 'Read usage and analytics',
  'jobs:read': 'Read processing jobs',
  'ai:use': 'Run AI analysis (tagging, captions, OCR, background removal)',
  'presets:manage': 'Manage upload presets and named transformations',
  'webhooks:manage': 'Manage webhook endpoints',
};

export type KeyStatusKind = 'active' | 'rotated' | 'expired' | 'revoked';

export interface KeyStatus {
  kind: KeyStatusKind;
  label: string;
  variant: 'success' | 'info' | 'muted' | 'destructive';
}

/** Status of a key at `now` (ms). Use the query's `dataUpdatedAt` to keep rendering pure. */
export function keyStatus(key: ApiKeyDto, now: number): KeyStatus {
  if (key.revokedAt) return { kind: 'revoked', label: 'Revoked', variant: 'destructive' };
  if (key.expiresAt && Date.parse(key.expiresAt) <= now) return { kind: 'expired', label: 'Expired', variant: 'muted' };
  if (key.previousSecretExpiresAt && Date.parse(key.previousSecretExpiresAt) > now) return { kind: 'rotated', label: 'Rotated', variant: 'info' };
  return { kind: 'active', label: 'Active', variant: 'success' };
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** Loose IPv4 / IPv6 address or CIDR check (the server normalises and validates strictly). */
export function isIpOrCidr(entry: string): boolean {
  const parts = entry.split('/');
  if (parts.length > 2) return false;
  const [address = '', prefix] = parts;
  const prefixOk = (max: number) => prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= max);
  if (IPV4.test(address)) return prefixOk(32);
  if (address.includes(':') && /^[0-9a-f:.]+$/i.test(address) && (address.match(/::/g)?.length ?? 0) <= 1 && address.split(':').length <= 8) {
    return prefixOk(128);
  }
  return false;
}

export function parseIpList(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export const EXPIRY_OPTIONS = [
  { value: 'never', label: 'Never' },
  { value: '30d', label: 'In 30 days', days: 30 },
  { value: '90d', label: 'In 90 days', days: 90 },
  { value: '1y', label: 'In 1 year', days: 365 },
  { value: 'custom', label: 'Custom date' },
] as const;
export type ExpiryChoice = (typeof EXPIRY_OPTIONS)[number]['value'] | 'keep';

/** Converts the expiry choice to the `expiresAt` payload (undefined = unchanged, null = never). */
export function expiryToIso(choice: ExpiryChoice, customDate: string): string | null | undefined {
  if (choice === 'keep') return undefined;
  if (choice === 'never') return null;
  if (choice === 'custom') return new Date(`${customDate}T23:59:59`).toISOString();
  const option = EXPIRY_OPTIONS.find((o) => o.value === choice);
  const days = option && 'days' in option ? option.days : 0;
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

/** Show-once values for SecretDialog after creating or rotating a key. */
export function secretEntries(key: ApiKeyWithSecretDto, ctx: { apiUrl: string; mediaUrl: string; cloudName: string }): Array<{ label: string; value: string }> {
  return [
    { label: 'API key', value: key.apiKey },
    { label: 'API secret', value: key.apiSecret },
    {
      label: 'Environment variables (@cloudmedia/sdk)',
      value: [
        `CLOUDMEDIA_API_URL=${ctx.apiUrl}`,
        `CLOUDMEDIA_MEDIA_URL=${ctx.mediaUrl}`,
        `CLOUDMEDIA_CLOUD_NAME=${ctx.cloudName}`,
        `CLOUDMEDIA_API_KEY=${key.apiKey}`,
        `CLOUDMEDIA_API_SECRET=${key.apiSecret}`,
      ].join('\n'),
    },
    { label: 'Test with cURL (HTTP Basic auth)', value: `curl -u "${key.apiKey}:${key.apiSecret}" "${ctx.apiUrl}/api/v1/assets?pageSize=5"` },
  ];
}
