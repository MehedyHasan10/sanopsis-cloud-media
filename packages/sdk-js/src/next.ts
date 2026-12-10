/**
 * @cloudmedia/sdk/next — Next.js helpers.
 *
 * 1. `next/image` loader (client-safe, no secret):
 *
 *      // cloudmedia-loader.ts           next.config.ts: images: { loader: 'custom', loaderFile: './cloudmedia-loader.ts' }
 *      'use client';
 *      import { createCloudMediaLoader } from '@cloudmedia/sdk/next';
 *      export default createCloudMediaLoader({
 *        mediaUrl: process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL,
 *        cloudName: process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME,
 *      });
 *
 * 2. Route handler minting upload tokens (server-only, uses CLOUDMEDIA_* env incl. the secret):
 *
 *      // app/api/upload-token/route.ts
 *      import { createUploadTokenHandler } from '@cloudmedia/sdk/next';
 *      export const POST = createUploadTokenHandler({ authorize: async (req) => !!(await getSession(req)) });
 */

import { CloudMedia, type CloudMediaConfig, type UploadTokenOptions } from './client.js';
import { buildUrl, normalizeCategory, type ResourceType } from './delivery.js';
import { CloudMediaError } from './errors.js';
import type { TransformationOptions } from './transformation.js';

// -------------------------------------------------------------------------------------------
// Image loader
// -------------------------------------------------------------------------------------------

export interface ImageLoaderProps {
  src: string;
  width: number;
  quality?: number;
}

export interface CloudMediaLoaderConfig {
  mediaUrl?: string;
  cloudName?: string;
  /** Extra transformation options merged into the sizing step (e.g. `{ crop: 'fill', gravity: 'auto' }`). */
  transformation?: TransformationOptions;
  /** Adds a type segment (`image` → `/images/`). Default: none. */
  category?: ResourceType;
  /** Default quality when next/image passes none (default `'auto'`). */
  defaultQuality?: number | 'auto';
}

const KNOWN_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'svg',
  'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'pdf',
]);

/** Splits `folder/name.jpg` into public id + extension (only for known media extensions). */
export function splitPublicId(src: string): { publicId: string; extension?: string } {
  const clean = src.replace(/^\/+/, '').split(/[?#]/)[0] ?? '';
  const slash = clean.lastIndexOf('/');
  const dot = clean.lastIndexOf('.');
  if (dot > slash + 1) {
    const ext = clean.slice(dot + 1).toLowerCase();
    if (KNOWN_EXTENSIONS.has(ext)) return { publicId: clean.slice(0, dot), extension: ext };
  }
  return { publicId: clean };
}

function readPublicEnv(): { mediaUrl?: string; cloudName?: string } {
  // Literal references so Next.js inlines NEXT_PUBLIC_* values into client bundles.
  try {
    return {
      mediaUrl: process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL || process.env.CLOUDMEDIA_MEDIA_URL,
      cloudName: process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME || process.env.CLOUDMEDIA_CLOUD_NAME,
    };
  } catch {
    return {};
  }
}

declare const process: { env: Record<string, string | undefined> };

/**
 * Creates a `next/image` loader. `src` is a public id (optionally with extension, e.g.
 * `products/shoe` or `products/shoe.jpg`); absolute URLs are returned unchanged.
 * Output: `{mediaUrl}/{cloud}/w_{width},c_limit,q_{quality|auto}[,f_auto]/{publicId}[.ext]`
 * (`f_auto` only when the src has no explicit extension).
 */
export function createCloudMediaLoader(config: CloudMediaLoaderConfig = {}) {
  return function cloudMediaImageLoader({ src, width, quality }: ImageLoaderProps): string {
    if (/^(https?:)?\/\//i.test(src) || src.startsWith('data:') || src.startsWith('blob:')) return src;
    const env = config.mediaUrl ? {} : readPublicEnv();
    const mediaUrl = config.mediaUrl ?? env.mediaUrl;
    const cloudName = config.cloudName ?? env.cloudName;
    if (!mediaUrl) throw new CloudMediaError('cloudMediaLoader: set mediaUrl or NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL');
    const { publicId, extension } = splitPublicId(src);
    const step: TransformationOptions = {
      crop: 'limit',
      ...config.transformation,
      width,
      quality: quality ?? config.transformation?.quality ?? config.defaultQuality ?? 'auto',
    };
    if (!extension && !step.format) step.format = 'auto';
    return buildUrl({ mediaUrl, cloudName }, publicId, {
      transformation: step,
      format: extension,
      category: config.category ? normalizeCategory(config.category) : undefined,
    });
  };
}

/** Loader configured from NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL / NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME. */
export const cloudMediaLoader = (props: ImageLoaderProps): string => createCloudMediaLoader()(props);

export default cloudMediaLoader;

// -------------------------------------------------------------------------------------------
// Server helpers
// -------------------------------------------------------------------------------------------

let cachedClient: CloudMedia | undefined;

/** Server-side client from CLOUDMEDIA_* env vars (cached). Never import this into client components. */
export function getCloudMediaClient(overrides?: CloudMediaConfig): CloudMedia {
  if (overrides) return CloudMedia.fromEnv(overrides);
  cachedClient ??= CloudMedia.fromEnv();
  return cachedClient;
}

export interface UploadTokenRequestBody {
  filename?: string;
  size?: number;
  type?: string;
  [key: string]: unknown;
}

export interface UploadTokenHandlerOptions {
  /** Defaults to `getCloudMediaClient()` (CLOUDMEDIA_* env). */
  client?: CloudMedia;
  /**
   * Authorise the caller (session check!). Return `false` to reject (401), `true` to allow, or an
   * object of constraints that override `defaults` for this user (e.g. a per-user folder).
   */
  authorize?: (request: Request, body: UploadTokenRequestBody) => boolean | UploadTokenOptions | Promise<boolean | UploadTokenOptions>;
  /** Constraints baked into every token (folder, maxBytes, allowedFormats, access, tags, expiresIn…). */
  defaults?: UploadTokenOptions;
  /** Body fields the browser may set (default none). E.g. `['tags']`. Values are type-checked. */
  allowClientOptions?: ReadonlyArray<keyof UploadTokenOptions>;
  /** Rejects when `body.size` exceeds this (also sent as `maxBytes` when no default is set). */
  maxBytes?: number;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

const CLIENT_OPTION_TYPES: Record<keyof UploadTokenOptions, (v: unknown) => boolean> = {
  projectId: (v) => typeof v === 'string',
  folder: (v) => typeof v === 'string' && !v.includes('..'),
  publicId: (v) => typeof v === 'string' && !v.includes('..'),
  access: (v) => v === 'PUBLIC' || v === 'SIGNED' || v === 'PRIVATE',
  tags: (v) => Array.isArray(v) && v.length <= 50 && v.every((t) => typeof t === 'string'),
  maxBytes: (v) => typeof v === 'number' && v > 0,
  allowedFormats: (v) => Array.isArray(v) && v.every((t) => typeof t === 'string'),
  uploadPreset: (v) => typeof v === 'string',
  expiresIn: (v) => typeof v === 'number' && v >= 30 && v <= 3600,
};

/**
 * Next.js App Router route handler (`export const POST = createUploadTokenHandler(…)`) that
 * returns `{ token, expiresAt, uploadUrl, header }` for the browser. Works in any runtime that
 * has `Request`/`Response` (Node, Edge).
 */
export function createUploadTokenHandler(options: UploadTokenHandlerOptions = {}) {
  return async function POST(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    let body: UploadTokenRequestBody = {};
    try {
      const text = await request.text();
      body = text ? (JSON.parse(text) as UploadTokenRequestBody) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    } catch {
      return json({ error: 'Invalid JSON body' }, 400);
    }
    let overrides: UploadTokenOptions = {};
    if (options.authorize) {
      const decision = await options.authorize(request, body);
      if (decision === false) return json({ error: 'Unauthorized' }, 401);
      if (decision && typeof decision === 'object') overrides = decision;
    }
    if (options.maxBytes !== undefined && typeof body.size === 'number' && body.size > options.maxBytes) {
      return json({ error: `File is larger than ${options.maxBytes} bytes` }, 413);
    }
    const fromClient: UploadTokenOptions = {};
    for (const key of options.allowClientOptions ?? []) {
      const value = body[key];
      if (value === undefined) continue;
      if (!CLIENT_OPTION_TYPES[key]?.(value)) return json({ error: `Invalid ${String(key)}` }, 400);
      (fromClient as Record<string, unknown>)[key] = value;
    }
    const tokenOptions: UploadTokenOptions = { ...fromClient, ...options.defaults, ...overrides };
    if (tokenOptions.maxBytes === undefined && options.maxBytes !== undefined) tokenOptions.maxBytes = options.maxBytes;
    try {
      const client = options.client ?? getCloudMediaClient();
      const token = await client.createUploadToken(tokenOptions);
      return json(token);
    } catch (err) {
      const e = err as CloudMediaError;
      const status = e.statusCode && e.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 502;
      return json({ error: 'Could not create upload token', requestId: e.requestId }, status);
    }
  };
}

/** Server-side signed delivery URL helper (route handlers / server components / server actions). */
export function signedMediaUrl(publicId: string, options: Parameters<CloudMedia['signedUrl']>[1] = {}, client: CloudMedia = getCloudMediaClient()): Promise<string> {
  return client.signedUrl(publicId, options);
}
