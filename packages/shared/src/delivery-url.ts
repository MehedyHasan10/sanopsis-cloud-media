/**
 * Delivery URL building and parsing.
 *
 *   {base}/{cloudName}/{type?}/{transformation?}/{v<version>?}/{publicId}.{ext}
 *
 * With a verified custom domain the `cloudName` segment is omitted. See docs/ARCHITECTURE.md §8.
 */

import { AssetCategory, CATEGORY_URL_SEGMENT, URL_SEGMENT_CATEGORY, formatForExtension } from './formats';
import { isTransformationSegment, serializeTransformation, TransformStep } from './transformations';

export const PUBLIC_ID_MAX_LENGTH = 255;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/;
const VERSION_PATTERN = /^v(\d{1,12})$/;

/** Returns an error message when the public id is not allowed, otherwise null. */
export function validatePublicId(publicId: string): string | null {
  if (!publicId || publicId.length > PUBLIC_ID_MAX_LENGTH) return `Public id must be 1-${PUBLIC_ID_MAX_LENGTH} characters`;
  const segments = publicId.split('/');
  for (const segment of segments) {
    if (!SEGMENT_PATTERN.test(segment) || segment === '.' || segment.includes('..')) {
      return 'Public id segments may contain letters, digits, "_", "-" and "." and must not be empty';
    }
    if (isTransformationSegment(segment)) return `Public id segment "${segment}" looks like a transformation`;
    if (VERSION_PATTERN.test(segment)) return `Public id segment "${segment}" looks like a version`;
  }
  if (segments[0] === 's' || segments[0] === '_hls') return 'Public id must not start with a reserved segment';
  return null;
}

/** Turns an arbitrary filename into a valid public id segment (without extension). */
export function slugifyFilename(filename: string): string {
  const base = filename.replace(/\.[A-Za-z0-9]{1,8}$/, '');
  const slug = base
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 100);
  const candidate = slug || 'file';
  return isTransformationSegment(candidate) || VERSION_PATTERN.test(candidate) ? `file_${candidate}` : candidate;
}

export interface DeliveryUrlOptions {
  /** Media origin, e.g. https://media.example.com (no trailing slash needed). */
  baseUrl: string;
  /** Omit when baseUrl is the project's verified custom domain. */
  cloudName?: string;
  category?: AssetCategory;
  publicId: string;
  /** Output extension; defaults to the asset format when the caller supplies it. */
  extension?: string;
  transformation?: string | TransformStep[];
  version?: number;
  /** Include the category segment (images/videos/...). Defaults to true. */
  includeType?: boolean;
  query?: Record<string, string | number | undefined>;
}

export function buildDeliveryPath(options: Omit<DeliveryUrlOptions, 'baseUrl' | 'query'>): string {
  const parts: string[] = [];
  if (options.cloudName) parts.push(options.cloudName);
  if (options.category && options.includeType !== false) parts.push(CATEGORY_URL_SEGMENT[options.category]);
  const transformation =
    typeof options.transformation === 'string' ? options.transformation : options.transformation ? serializeTransformation(options.transformation) : '';
  if (transformation) parts.push(transformation);
  if (options.version) parts.push(`v${options.version}`);
  const publicId = options.publicId
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  parts.push(options.extension ? `${publicId}.${options.extension}` : publicId);
  return '/' + parts.join('/');
}

export function buildDeliveryUrl(options: DeliveryUrlOptions): string {
  const url = options.baseUrl.replace(/\/+$/, '') + buildDeliveryPath(options);
  const query = Object.entries(options.query ?? {}).filter(([, v]) => v !== undefined && v !== '');
  if (!query.length) return url;
  return url + '?' + query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
}

export interface ParsedDeliveryPath {
  cloudName?: string;
  category?: AssetCategory;
  /** Raw segment text when the type segment was present (needed for the fallback lookup). */
  typeSegment?: string;
  transformation: string;
  version?: number;
  /** Public id without extension. */
  publicId: string;
  /** Requested extension (may differ from the stored format), lower case. */
  extension?: string;
}

/**
 * Splits a delivery path. Returns null for paths that cannot be a delivery URL.
 * Callers should retry with `typeSegment` folded back into the public id when the
 * lookup fails (a folder may share its name with a type segment).
 */
export function parseDeliveryPath(path: string, hasCloudName = true): ParsedDeliveryPath | null {
  let segments: string[];
  try {
    segments = path
      .replace(/^\/+/, '')
      .split('/')
      .map((s) => decodeURIComponent(s));
  } catch {
    return null;
  }
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const result: ParsedDeliveryPath = { transformation: '', publicId: '' };
  if (hasCloudName) {
    const cloud = segments.shift();
    if (!cloud || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(cloud)) return null;
    result.cloudName = cloud;
  }
  const maybeType = segments[0];
  if (maybeType && segments.length > 1 && URL_SEGMENT_CATEGORY[maybeType]) {
    result.category = URL_SEGMENT_CATEGORY[maybeType];
    result.typeSegment = maybeType;
    segments.shift();
  }
  const transformationSteps: string[] = [];
  while (segments.length > 1 && isTransformationSegment(segments[0]!)) transformationSteps.push(segments.shift()!);
  result.transformation = transformationSteps.join('/');
  const version = segments.length > 1 ? VERSION_PATTERN.exec(segments[0]!) : null;
  if (version) {
    result.version = Number(version[1]);
    segments.shift();
  }
  if (!segments.length) return null;
  let last = segments.pop()!;
  const dot = last.lastIndexOf('.');
  if (dot > 0) {
    const ext = last.slice(dot + 1).toLowerCase();
    if (formatForExtension(ext) || ext === 'm3u8' || ext === 'jpeg') {
      result.extension = ext === 'jpeg' ? 'jpg' : ext;
      last = last.slice(0, dot);
    }
  }
  segments.push(last);
  result.publicId = segments.join('/');
  if (result.publicId.length > PUBLIC_ID_MAX_LENGTH) return null;
  return result;
}

/**
 * Canonical string covered by a delivery signature. The signature binds the exact path
 * (including transformation) and expiry, so a signed URL cannot be reused for other variants.
 */
export function deliverySignaturePayload(path: string, expiresAt: number, apiKey?: string): string {
  return `${apiKey ?? ''}\n${path}\n${expiresAt}`;
}

/** Canonical string covered by a signed-upload signature (sorted key=value pairs). */
export function uploadSignaturePayload(params: Record<string, string | number | boolean | undefined>): string {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '' && !['file', 'signature', 'api_key'].includes(k))
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}
