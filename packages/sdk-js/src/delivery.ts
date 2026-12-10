/**
 * Delivery URL building (no network).
 *
 *   {mediaUrl}/{cloudName}/{type?}/{transformation?}/{v<version>?}/{publicId}.{ext}
 *
 * `buildDeliveryPath` is copied from packages/shared/src/delivery-url.ts (identical behaviour).
 * Signed delivery URLs follow docs/API.md:
 *   sig = base64url(HMAC_SHA256(api_secret, "<api_key>\n<path>\n<exp>")), appended as ?exp=&sig=&key=
 */

import { ConfigurationError, TransformationError } from './errors.js';
import { hmacSha256, hmacSha256Sync, toBase64Url } from './crypto.js';
import {
  buildTransformation,
  serializeStep,
  toTransformStep,
  TRANSFORMATION_OPTION_KEYS,
  TransformationInput,
  TransformationOptions,
} from './transformation.js';
import type { AssetCategory } from './types.js';

export const CATEGORY_URL_SEGMENT: Record<AssetCategory, string> = {
  IMAGE: 'images',
  VIDEO: 'videos',
  AUDIO: 'audio',
  DOCUMENT: 'documents',
  ARCHIVE: 'files',
};

/** Accepted spellings for the URL type segment. */
export type ResourceType =
  | AssetCategory
  | 'image' | 'images'
  | 'video' | 'videos'
  | 'audio'
  | 'document' | 'documents'
  | 'archive' | 'file' | 'files';

const TYPE_ALIASES: Record<string, AssetCategory> = {
  image: 'IMAGE', images: 'IMAGE',
  video: 'VIDEO', videos: 'VIDEO',
  audio: 'AUDIO',
  document: 'DOCUMENT', documents: 'DOCUMENT',
  archive: 'ARCHIVE', archives: 'ARCHIVE', file: 'ARCHIVE', files: 'ARCHIVE',
};

export function normalizeCategory(type: ResourceType | string | undefined | null): AssetCategory | undefined {
  if (!type) return undefined;
  const upper = type.toUpperCase();
  if (upper in CATEGORY_URL_SEGMENT) return upper as AssetCategory;
  const alias = TYPE_ALIASES[type.toLowerCase()];
  if (!alias) throw new TransformationError(`Unknown resource type "${type}" (use image, video, audio, document or archive)`);
  return alias;
}

export interface DeliveryPathOptions {
  cloudName?: string;
  category?: AssetCategory;
  publicId: string;
  extension?: string;
  transformation?: string;
  version?: number;
  includeType?: boolean;
}

/** Copied from packages/shared/src/delivery-url.ts. Returns a path starting with "/". */
export function buildDeliveryPath(options: DeliveryPathOptions): string {
  const parts: string[] = [];
  if (options.cloudName) parts.push(options.cloudName);
  if (options.category && options.includeType !== false) parts.push(CATEGORY_URL_SEGMENT[options.category]);
  const transformation = options.transformation ?? '';
  if (transformation) parts.push(transformation);
  if (options.version) parts.push(`v${options.version}`);
  const publicId = options.publicId
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  parts.push(options.extension ? `${publicId}.${options.extension}` : publicId);
  return '/' + parts.join('/');
}

/** Options for `url()`. Any transformation option (`width`, `crop`, …) may also be given inline. */
export interface UrlOptions extends TransformationOptions {
  /** Transformation string, options object, or chain of steps. Inline options are appended as a last step. */
  transformation?: TransformationInput;
  /**
   * Delivery format = file extension (`jpg`, `webp`, `mp4`, `m3u8`, …). For images the extension
   * implies `f_<ext>`. NOTE: unlike `transformation.format` this does not add an `f_` parameter.
   */
  format?: string;
  /** Asset version (`v<version>` segment) to bust caches after a replace. */
  version?: number | string;
  /** Adds the type segment: `image`/`video`/`audio`/`document`/`archive` (or IMAGE/…, images/…). */
  category?: ResourceType;
  /** Alias of `category`. */
  resourceType?: ResourceType;
  /** Sign the URL with the API secret (server-side only). */
  signed?: boolean;
  /** Signature lifetime in seconds (default 3600). */
  expiresIn?: number;
  /** Absolute expiry (unix seconds); overrides `expiresIn`. */
  expiresAt?: number;
  /** Adds `dl=1` (download as attachment). */
  download?: boolean;
}

export interface UrlConfig {
  mediaUrl?: string;
  /** Omit when `mediaUrl` is a verified custom domain of the project. */
  cloudName?: string;
  apiKey?: string;
  apiSecret?: string;
}

const URL_ONLY_KEYS = new Set(['transformation', 'format', 'version', 'category', 'resourceType', 'signed', 'expiresIn', 'expiresAt', 'download']);

/** Splits url options into the transformation string and the remaining url options. */
export function resolveTransformation(options: UrlOptions): string {
  const inline: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (URL_ONLY_KEYS.has(key) || value === undefined || value === null) continue;
    if (!TRANSFORMATION_OPTION_KEYS.has(key)) throw new TransformationError(`Unknown url option "${key}"`);
    inline[key] = value;
  }
  const parts: string[] = [];
  const base = buildTransformation(options.transformation);
  if (base) parts.push(base);
  if (Object.keys(inline).length) {
    const step = serializeStep(toTransformStep(inline as TransformationOptions));
    if (step) parts.push(step);
  }
  return parts.join('/');
}

function parseVersion(version: number | string | undefined): number | undefined {
  if (version === undefined || version === null || version === '') return undefined;
  const n = typeof version === 'string' ? Number(version.replace(/^v/i, '')) : version;
  if (!Number.isInteger(n) || n < 0) throw new TransformationError('version must be a positive integer');
  return n || undefined;
}

interface PreparedUrl {
  base: string;
  basePath: string;
  path: string;
  query: Array<[string, string]>;
}

function prepare(config: UrlConfig, publicId: string, options: UrlOptions): PreparedUrl {
  if (!config.mediaUrl) throw new ConfigurationError('mediaUrl is required to build delivery URLs');
  if (!publicId) throw new TransformationError('publicId is required');
  const base = config.mediaUrl.replace(/\/+$/, '');
  const basePath = new URL(base).pathname.replace(/\/+$/, '');
  const format = options.format ? (options.format.toLowerCase() === 'jpeg' ? 'jpg' : options.format.toLowerCase()) : undefined;
  const path = buildDeliveryPath({
    cloudName: config.cloudName,
    category: normalizeCategory(options.category ?? options.resourceType),
    publicId: publicId.replace(/^\/+/, ''),
    extension: format,
    transformation: resolveTransformation(options),
    version: parseVersion(options.version),
  });
  return { base, basePath, path, query: options.download ? [['dl', '1']] : [] };
}

function assemble(p: PreparedUrl, signature?: { exp: number; sig: string; key: string }): string {
  const query: Array<[string, string]> = [];
  if (signature) {
    query.push(['exp', String(signature.exp)], ['sig', signature.sig]);
    if (signature.key) query.push(['key', signature.key]);
  }
  query.push(...p.query);
  const qs = query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return p.base + p.path + (qs ? `?${qs}` : '');
}

function expiry(options: UrlOptions, now: number): number {
  if (options.expiresAt !== undefined) return Math.floor(options.expiresAt);
  return Math.floor(now / 1000) + Math.floor(options.expiresIn ?? 3600);
}

function requireSecret(config: UrlConfig): { apiKey: string; apiSecret: string } {
  if (!config.apiKey || !config.apiSecret) {
    throw new ConfigurationError('Signed URLs need apiKey and apiSecret (server-side only). In browsers, ask your backend for a signed URL.');
  }
  return { apiKey: config.apiKey, apiSecret: config.apiSecret };
}

/**
 * The exact string covered by a delivery signature: "<api_key>\n<path>\n<exp>", where <path> is
 * the URL path as requested from the media origin (including any path prefix of mediaUrl).
 */
export function deliverySignaturePayload(path: string, expiresAt: number, apiKey?: string): string {
  return `${apiKey ?? ''}\n${path}\n${expiresAt}`;
}

/** Builds a delivery URL. Signing (`signed: true`) is synchronous and therefore Node.js-only; see `buildSignedUrl`. */
export function buildUrl(config: UrlConfig, publicId: string, options: UrlOptions = {}, now = Date.now()): string {
  const p = prepare(config, publicId, options);
  if (!options.signed) return assemble(p);
  const { apiKey, apiSecret } = requireSecret(config);
  const exp = expiry(options, now);
  const sig = toBase64Url(hmacSha256Sync(apiSecret, deliverySignaturePayload(p.basePath + p.path, exp, apiKey)));
  return assemble(p, { exp, sig, key: apiKey });
}

/** Builds a signed delivery URL in any runtime (WebCrypto fallback). */
export async function buildSignedUrl(config: UrlConfig, publicId: string, options: UrlOptions = {}, now = Date.now()): Promise<string> {
  const p = prepare(config, publicId, options);
  const { apiKey, apiSecret } = requireSecret(config);
  const exp = expiry(options, now);
  const sig = toBase64Url(await hmacSha256(apiSecret, deliverySignaturePayload(p.basePath + p.path, exp, apiKey)));
  return assemble(p, { exp, sig, key: apiKey });
}

export const DEFAULT_SRCSET_WIDTHS: readonly number[] = [320, 480, 640, 768, 1024, 1280, 1600, 1920];

export interface SrcsetOptions extends UrlOptions {
  /** Candidate widths in pixels (default `DEFAULT_SRCSET_WIDTHS`). */
  widths?: readonly number[];
}

/**
 * Applies a target width to a transformation, the same way in every SDK:
 * the width goes into the last options-object step (a pixel height is scaled proportionally);
 * without such a step a `w_<width>,c_limit` step is appended.
 */
export function withWidth(options: UrlOptions, width: number): UrlOptions {
  const inlineKeys = Object.keys(options).filter((k) => !URL_ONLY_KEYS.has(k) && (options as Record<string, unknown>)[k] !== undefined);
  const scale = (step: TransformationOptions): TransformationOptions => {
    const next: TransformationOptions = { ...step, width };
    const w0 = typeof step.width === 'string' ? Number(step.width) : step.width;
    const h0 = typeof step.height === 'string' ? Number(step.height) : step.height;
    if (typeof w0 === 'number' && typeof h0 === 'number' && w0 > 1 && h0 > 1) next.height = Math.round((h0 * width) / w0);
    return next;
  };
  if (inlineKeys.length) {
    const inline: Record<string, unknown> = {};
    for (const k of inlineKeys) inline[k] = (options as Record<string, unknown>)[k];
    const scaled = scale(inline as TransformationOptions);
    return { ...options, ...scaled };
  }
  const t = options.transformation;
  if (t && typeof t === 'object' && !Array.isArray(t)) return { ...options, transformation: scale(t as TransformationOptions) };
  if (Array.isArray(t) && t.length && typeof t[t.length - 1] === 'object') {
    const chain = [...t];
    chain[chain.length - 1] = scale(chain[chain.length - 1] as TransformationOptions);
    return { ...options, transformation: chain };
  }
  const chain: Array<string | TransformationOptions> = t === undefined || t === null || t === '' ? [] : Array.isArray(t) ? [...t] : [t as string];
  chain.push({ width, crop: 'limit' });
  return { ...options, transformation: chain };
}

/** `srcset` attribute value: "<url> 320w, <url> 640w, …". */
export function buildSrcset(config: UrlConfig, publicId: string, options: SrcsetOptions = {}, now = Date.now()): string {
  const { widths = DEFAULT_SRCSET_WIDTHS, ...rest } = options;
  const unique = [...new Set(widths.map((w) => Math.round(w)))].filter((w) => w > 0).sort((a, b) => a - b);
  return unique.map((w) => `${buildUrl(config, publicId, withWidth(rest, w), now)} ${w}w`).join(', ');
}
