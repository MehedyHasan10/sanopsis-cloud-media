import { buildDeliveryUrl, type AssetCategory, type AssetDto, type JobDto, type ProjectDto } from '@cloudmedia/shared';
import type { AiJobResult, AiLabel, AiOperation } from '@/lib/api-contract-extensions';

/** Tabs of the asset detail view (also the `?tab=` value on /media/[id]). */
export const ASSET_TABS = ['preview', 'details', 'delivery', 'versions', 'derivatives', 'jobs', 'ai'] as const;
export type AssetTab = (typeof ASSET_TABS)[number];

export function isAssetTab(value: unknown): value is AssetTab {
  return typeof value === 'string' && (ASSET_TABS as readonly string[]).includes(value);
}

export const CATEGORY_SINGULAR: Record<AssetCategory, string> = {
  IMAGE: 'Image',
  VIDEO: 'Video',
  AUDIO: 'Audio',
  DOCUMENT: 'Document',
  ARCHIVE: 'Archive',
};

export function isProcessing(asset: Pick<AssetDto, 'status'>): boolean {
  return asset.status === 'UPLOADING' || asset.status === 'SCANNING';
}

/** True when the asset can be delivered (signed URLs, embeds, QR codes, share links). */
export function isDeliverable(asset: Pick<AssetDto, 'status' | 'deletedAt'>): boolean {
  return asset.status === 'READY' && !asset.deletedAt;
}

// -------------------------------------------------------------------------------------------------
// Delivery URLs
// -------------------------------------------------------------------------------------------------

export interface DeliveryBase {
  baseUrl: string;
  /** Only set when `baseUrl` is the bare media origin (deliveryBaseUrl already contains it). */
  cloudName?: string;
}

/**
 * `ProjectDto.deliveryBaseUrl` already ends with the cloud name (or is the verified custom domain),
 * so the cloud name is only added when falling back to the configured media origin.
 */
export function deliveryBaseFor(project: Pick<ProjectDto, 'deliveryBaseUrl' | 'cloudName'> | null, mediaUrl: string): DeliveryBase | null {
  if (!project) return null;
  if (project.deliveryBaseUrl) return { baseUrl: project.deliveryBaseUrl };
  return { baseUrl: mediaUrl, cloudName: project.cloudName };
}

export function assetDeliveryUrl(
  asset: Pick<AssetDto, 'category' | 'publicId' | 'extension'>,
  base: DeliveryBase,
  options: { version?: number; extension?: string; transformation?: string } = {},
): string {
  return buildDeliveryUrl({
    baseUrl: base.baseUrl,
    cloudName: base.cloudName,
    category: asset.category,
    publicId: asset.publicId,
    extension: options.extension ?? asset.extension,
    transformation: options.transformation,
    version: options.version,
  });
}

/** Image formats every evergreen browser renders natively in an <img>. */
export const NATIVE_IMAGE_FORMATS: ReadonlySet<string> = new Set(['jpg', 'png', 'webp', 'avif', 'gif', 'bmp', 'svg']);
/** Containers browsers usually play in a <video> element. */
export const BROWSER_VIDEO_FORMATS: ReadonlySet<string> = new Set(['mp4', 'webm', 'mov']);
export const TEXT_FORMATS: ReadonlySet<string> = new Set(['txt', 'csv', 'json']);
export const OFFICE_FORMATS: ReadonlySet<string> = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);

/** Expiry choices for signed delivery URLs (server allows 60 s – 7 days). */
export const SIGNED_URL_EXPIRY = [
  { value: '3600', label: '1 hour', seconds: 3600 },
  { value: '21600', label: '6 hours', seconds: 21_600 },
  { value: '86400', label: '24 hours', seconds: 86_400 },
  { value: '604800', label: '7 days', seconds: 604_800 },
] as const;

/** Share link expiry presets; `never` omits expiresIn. */
export const SHARE_EXPIRY_PRESETS = [
  { value: '1h', label: '1 hour', seconds: 3600 },
  { value: '24h', label: '24 hours', seconds: 86_400 },
  { value: '7d', label: '7 days', seconds: 7 * 86_400 },
  { value: '30d', label: '30 days', seconds: 30 * 86_400 },
  { value: 'never', label: 'Never', seconds: null },
] as const;
export type ShareExpiryPreset = (typeof SHARE_EXPIRY_PRESETS)[number]['value'];

// -------------------------------------------------------------------------------------------------
// Formatting
// -------------------------------------------------------------------------------------------------

export function formatBitrate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps) || bps <= 0) return '—';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(bps >= 10_000_000 ? 0 : 1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
}

export function shortHash(value: string, length = 12): string {
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export function lastSegment(publicId: string): string {
  return publicId.split('/').pop() || publicId;
}

/** True when keyboard focus is in a control that uses arrow keys itself. */
export function isArrowKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return !!target.closest(
    'input, textarea, select, video, audio, [role="tablist"], [role="radiogroup"], [role="menu"], [role="menubar"], [role="listbox"], [role="slider"], [role="grid"], [role="tree"], [role="combobox"]',
  );
}

// -------------------------------------------------------------------------------------------------
// Tags (mirrors the server's sanitizeTags: lower case, ≤ 64 chars, letters/digits/_ .:-)
// -------------------------------------------------------------------------------------------------

export const MAX_TAGS = 50;
const TAG_PATTERN = /^[\p{L}\p{N}_ .:-]+$/u;

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Returns an error message for an invalid (normalized) tag, otherwise null. */
export function tagError(tag: string): string | null {
  if (!tag) return 'Tags cannot be empty';
  if (tag.length > 64) return `"${tag.slice(0, 20)}…" is longer than 64 characters`;
  if (!TAG_PATTERN.test(tag)) return `"${tag}" may only contain letters, digits, spaces and _ . : -`;
  return null;
}

// -------------------------------------------------------------------------------------------------
// CSV
// -------------------------------------------------------------------------------------------------

/** Picks the most frequent of , ; tab | in the first line (outside quotes). */
export function detectDelimiter(text: string): string {
  const candidates = [',', ';', '\t', '|'];
  const counts = new Map<string, number>(candidates.map((c) => [c, 0]));
  let inQuotes = false;
  for (let i = 0; i < text.length && i < 4096; i++) {
    const ch = text[i]!;
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ',';
  let bestCount = 0;
  for (const [c, n] of counts) {
    if (n > bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}

/**
 * RFC 4180-style parser: quoted fields, escaped quotes (""), delimiters and line breaks inside
 * quotes, CRLF/LF line endings. Stops after `maxRows` rows; `complete` is false when it stopped early
 * or the input ended inside a quoted field (truncated file).
 */
export function parseCsv(text: string, maxRows: number, delimiter = detectDelimiter(text)): { rows: string[][]; complete: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const pushRow = () => {
    row.push(field);
    field = '';
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };
  while (i < source.length) {
    const ch = source[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      pushRow();
      i += ch === '\r' && source[i + 1] === '\n' ? 2 : 1;
      if (rows.length >= maxRows) return { rows, complete: source.slice(i).trim() === '' };
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) return { rows, complete: false };
  if (field !== '' || row.length) pushRow();
  return { rows: rows.slice(0, maxRows), complete: rows.length <= maxRows };
}

// -------------------------------------------------------------------------------------------------
// AI job results (JobDto.result is untyped JSON: validate every field before rendering)
// -------------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toLabels(value: unknown): AiLabel[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .filter((l) => typeof l.label === 'string')
    .map((l) => ({ label: l.label as string, confidence: typeof l.confidence === 'number' ? l.confidence : 0 }));
}

const AI_OPERATIONS: readonly AiOperation[] = ['tag', 'caption', 'ocr', 'moderate', 'embed', 'remove_background', 'quality', 'detect'];

/** Parses an `ai.*` job result into a validated AiJobResult (unknown fields dropped). */
export function parseAiJobResult(value: unknown): AiJobResult | null {
  if (!isRecord(value)) return null;
  const result: AiJobResult = {};
  if (Array.isArray(value.tags)) result.tags = toLabels(value.tags);
  if (typeof value.caption === 'string') result.caption = value.caption;
  if (isRecord(value.ocr) && typeof value.ocr.text === 'string') {
    result.ocr = { text: value.ocr.text, language: typeof value.ocr.language === 'string' ? value.ocr.language : null };
  }
  if (isRecord(value.moderation) && typeof value.moderation.status === 'string') {
    const status = value.moderation.status;
    if (status === 'approved' || status === 'flagged' || status === 'rejected') {
      result.moderation = { status, labels: toLabels(value.moderation.labels) };
    }
  }
  if (isRecord(value.quality) && typeof value.quality.score === 'number') {
    const q = value.quality;
    result.quality = {
      score: q.score as number,
      sharpness: typeof q.sharpness === 'number' ? q.sharpness : undefined,
      exposure: typeof q.exposure === 'number' ? q.exposure : undefined,
      noise: typeof q.noise === 'number' ? q.noise : undefined,
      issues: Array.isArray(q.issues) ? q.issues.filter((s): s is string => typeof s === 'string') : undefined,
    };
  }
  if (Array.isArray(value.detections)) {
    result.detections = value.detections.filter(isRecord).flatMap((d) => {
      const box = d.box;
      if (typeof d.label !== 'string' || !isRecord(box)) return [];
      const num = (v: unknown) => (typeof v === 'number' ? v : 0);
      return [
        {
          label: d.label,
          confidence: typeof d.confidence === 'number' ? d.confidence : 0,
          box: { x: num(box.x), y: num(box.y), width: num(box.width), height: num(box.height) },
        },
      ];
    });
  }
  if (isRecord(value.removeBackground) && typeof value.removeBackground.assetId === 'string') {
    const rb = value.removeBackground;
    result.removeBackground = {
      assetId: rb.assetId as string,
      publicId: typeof rb.publicId === 'string' ? rb.publicId : '',
      url: typeof rb.url === 'string' ? rb.url : null,
    };
  }
  if (isRecord(value.embed) && typeof value.embed.dimensions === 'number') result.embed = { dimensions: value.embed.dimensions };
  if (isRecord(value.errors)) {
    const errors: Partial<Record<AiOperation, string>> = {};
    for (const op of AI_OPERATIONS) {
      const message = value.errors[op];
      if (typeof message === 'string') errors[op] = message;
    }
    if (Object.keys(errors).length) result.errors = errors;
  }
  return result;
}

export function isAiJob(job: Pick<JobDto, 'type'>): boolean {
  return job.type.startsWith('ai.');
}

/** Confidence (0..1, or 0..100 from some engines) → percent 0..100. */
export function confidencePercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const pct = value <= 1 ? value * 100 : value;
  return Math.max(0, Math.min(100, pct));
}
