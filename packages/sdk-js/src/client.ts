/** The CloudMedia API client. */

import { CloudMediaError, ConfigurationError } from './errors.js';
import { HttpClient, QueryValue, RequestOptions } from './http.js';
import { sha256, toHex } from './crypto.js';
import { buildSignedUrl, buildSrcset, buildUrl, SrcsetOptions, UrlOptions } from './delivery.js';
import { buildTransformation, TransformationInput } from './transformation.js';
import { signUploadParams, signUploadParamsSync, SignableValue, SignedUploadParams } from './signing.js';
import { uploadFields, UploadFieldOptions, UploadProgress } from './fields.js';

export { uploadFields };
export type { UploadFieldOptions, UploadProgress };
import { normalizeUploadInput, NormalizedFile, UploadInput } from './upload-input.js';
import type {
  AssetAccess,
  AssetCategory,
  AssetDto,
  AssetStatus,
  AssetVersionDto,
  BulkActionResult,
  BulkUploadResult,
  EmbedDto,
  FolderDto,
  JobDto,
  JobStatus,
  Paginated,
  ShareLinkDto,
  SignedUrlResponse,
  TransformResult,
  UploadPartResult,
  UploadSessionDto,
  UploadTokenResponse,
  UsageDto,
} from './types.js';

export const DEFAULT_CHUNK_THRESHOLD = 32 * 1024 * 1024;

export interface CloudMediaConfig {
  /** API origin, e.g. `https://api.cloud.example.com` (the `/api/v1` suffix is added when missing). */
  apiUrl?: string;
  /** Media delivery origin, e.g. `https://media.example.com`. */
  mediaUrl?: string;
  /** Project cloud name (first delivery URL segment). Omit when mediaUrl is a verified custom domain. */
  cloudName?: string;
  apiKey?: string;
  /** API secret: SERVER-SIDE ONLY. Never ship it to browsers or mobile apps. */
  apiSecret?: string;
  /** Dashboard access token (Bearer). Alternative to API credentials. */
  accessToken?: string;
  /** Upload token from `POST /upload/presigned` (browser uploads without the secret). */
  uploadToken?: string;
  /** Per-attempt request timeout in ms (default 60 000; uploads of parts use the same value). */
  timeout?: number;
  /** Retries for 429 / 5xx / network errors (default 2). */
  maxRetries?: number;
  /** Max wait (ms) for one retry; a longer Retry-After fails fast (default 60 000). */
  maxRetryDelay?: number;
  /** Files larger than this use resumable upload sessions (default 32 MiB). */
  chunkThreshold?: number;
  /** Preferred part size for resumable uploads (the server may adjust it; default: server decides). */
  partSize?: number;
  /** Parallel part uploads (default 3). */
  partConcurrency?: number;
  /** Custom fetch implementation (defaults to global fetch). */
  fetch?: typeof fetch;
  /** Extra headers on every API request. */
  headers?: Record<string, string>;
  /** Allow `apiSecret` in a browser. Only for trusted internal tools — the secret becomes public. */
  dangerouslyAllowBrowser?: boolean;
}

export interface UploadOptions extends UploadFieldOptions {
  /** Filename sent to the server (defaults to File.name / path basename / "file"). */
  filename?: string;
  contentType?: string;
  /** Force (true) or forbid (false) resumable sessions; default: size > chunkThreshold. */
  resumable?: boolean;
  chunkThreshold?: number;
  partSize?: number;
  partConcurrency?: number;
  /** Resume an existing upload session (returned by `onSession`). */
  sessionId?: string;
  /** Called once the resumable session exists — persist `session.id` to resume after a crash. */
  onSession?: (session: UploadSessionDto) => void;
  onProgress?: (progress: UploadProgress) => void;
  /** Use an upload token (from `createUploadToken`) instead of API credentials. */
  uploadToken?: string;
  /** Pre-signed form fields (`api_key`, `timestamp`, `signature`, …) from `signUploadParams` on your server. */
  signedParams?: Record<string, string>;
  signal?: AbortSignal;
}

export interface UploadTokenOptions {
  projectId?: string;
  folder?: string;
  publicId?: string;
  access?: AssetAccess;
  tags?: string[];
  maxBytes?: number;
  allowedFormats?: string[];
  uploadPreset?: string;
  /** Token lifetime in seconds (server accepts 30-3600). */
  expiresIn?: number;
}

export interface ListAssetsParams {
  projectId?: string;
  q?: string;
  category?: AssetCategory;
  folderId?: string;
  folder?: string;
  recursive?: boolean;
  tags?: string[] | string;
  access?: AssetAccess;
  status?: AssetStatus;
  favorite?: boolean;
  trash?: boolean;
  format?: string;
  from?: string | Date;
  to?: string | Date;
  sort?: 'createdAt' | 'filename' | 'size' | 'updatedAt';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface UpdateAssetInput {
  filename?: string;
  publicId?: string;
  folderId?: string | null;
  tags?: string[];
  title?: string | null;
  description?: string | null;
  altText?: string | null;
  access?: AssetAccess;
}

export interface ShareOptions {
  expiresIn?: number;
  maxDownloads?: number;
  password?: string;
  allowDownload?: boolean;
}

export type BulkAction = 'delete' | 'restore' | 'purge' | 'move' | 'copy' | 'publish' | 'unpublish' | 'tag' | 'untag' | 'favorite' | 'unfavorite';

export interface WaitForJobOptions {
  /** Poll interval in ms (default 1000). */
  interval?: number;
  /** Give up after this many ms (default 300 000). */
  timeout?: number;
  signal?: AbortSignal;
  onProgress?: (job: JobDto) => void;
}

const TERMINAL_JOB_STATES: ReadonlySet<JobStatus> = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

/** JSON body for `POST /upload/sessions` (arrays stay arrays). */
function sessionBody(file: { filename: string; size: number }, options: UploadFieldOptions, partSize?: number): Record<string, unknown> {
  const body: Record<string, unknown> = { filename: file.filename, size: file.size };
  if (partSize) body.partSize = partSize;
  const tags = typeof options.tags === 'string' ? options.tags.split(',').map((t) => t.trim()).filter(Boolean) : options.tags;
  const eager = options.eager === undefined ? undefined : typeof options.eager === 'string' ? options.eager.split(';').filter(Boolean) : options.eager.map((t) => buildTransformation(t));
  const fields: Record<string, unknown> = {
    projectId: options.projectId,
    folder: options.folder,
    publicId: options.publicId,
    access: options.access,
    tags,
    title: options.title,
    description: options.description,
    altText: options.altText,
    uploadPreset: options.uploadPreset,
    overwrite: options.overwrite,
    useFilename: options.useFilename,
    uniqueFilename: options.uniqueFilename,
    eager,
    wait: options.wait,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) body[k] = v;
  return body;
}

async function runPool<T>(items: readonly T[], concurrency: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: unknown;
  const lanes = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (failure === undefined && next < items.length) {
      const index = next++;
      try {
        await worker(items[index] as T, index);
      } catch (err) {
        failure ??= err;
      }
    }
  });
  await Promise.all(lanes);
  if (failure !== undefined) throw failure;
}

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

function readEnv(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const value = env?.[name];
  return value === undefined || value === '' ? undefined : value;
}

export class CloudMedia {
  readonly config: Readonly<CloudMediaConfig>;
  readonly http: HttpClient;
  readonly assets: AssetsResource;
  readonly folders: FoldersResource;
  readonly jobs: JobsResource;
  readonly usage: UsageResource;

  constructor(config: CloudMediaConfig = {}) {
    if (config.apiSecret && isBrowser && !config.dangerouslyAllowBrowser) {
      throw new ConfigurationError(
        'apiSecret must never be used in a browser. Create upload tokens / signatures on your server, or pass dangerouslyAllowBrowser: true for trusted internal tools.',
      );
    }
    this.config = Object.freeze({ ...config });
    const fetchImpl = config.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
    this.http = new HttpClient({
      apiUrl: config.apiUrl ?? '',
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      accessToken: config.accessToken,
      timeout: config.timeout ?? 60_000,
      maxRetries: config.maxRetries ?? 2,
      maxRetryDelay: config.maxRetryDelay ?? 60_000,
      fetch: ((...args: Parameters<typeof fetch>) => {
        if (!fetchImpl) throw new ConfigurationError('No fetch implementation available; pass config.fetch');
        if (!config.apiUrl) throw new ConfigurationError('apiUrl is required for API calls');
        return fetchImpl(...args);
      }) as typeof fetch,
      headers: config.headers,
    });
    this.assets = new AssetsResource(this);
    this.folders = new FoldersResource(this);
    this.jobs = new JobsResource(this);
    this.usage = new UsageResource(this);
  }

  /**
   * Creates a client from environment variables: CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL,
   * CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET (server-side).
   */
  static fromEnv(overrides: CloudMediaConfig = {}): CloudMedia {
    return new CloudMedia({
      apiUrl: readEnv('CLOUDMEDIA_API_URL'),
      mediaUrl: readEnv('CLOUDMEDIA_MEDIA_URL'),
      cloudName: readEnv('CLOUDMEDIA_CLOUD_NAME'),
      apiKey: readEnv('CLOUDMEDIA_API_KEY'),
      apiSecret: readEnv('CLOUDMEDIA_API_SECRET'),
      ...overrides,
    });
  }

  /** Low-level escape hatch for endpoints without a dedicated method. Path is relative to /api/v1. */
  request<T = unknown>(method: string, path: string, options: { query?: Record<string, QueryValue>; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    return this.http.request<T>({ method, path: path.startsWith('/') ? path : `/${path}`, query: options.query, json: options.body, signal: options.signal });
  }

  // -------------------------------------------------------------------------------------------
  // URL helpers (no network)
  // -------------------------------------------------------------------------------------------

  /** Delivery URL. With `signed: true` this signs synchronously (Node.js only) — use `signedUrl()` elsewhere. */
  url(publicId: string, options: UrlOptions = {}): string {
    return buildUrl(this.config, publicId, options);
  }

  /** Signed delivery URL (`?exp=&sig=&key=`) in any runtime. Server-side only: needs the API secret. */
  signedUrl(publicId: string, options: Omit<UrlOptions, 'signed'> = {}): Promise<string> {
    return buildSignedUrl(this.config, publicId, { ...options, signed: true });
  }

  /** Responsive `srcset` value. */
  srcset(publicId: string, options: SrcsetOptions = {}): string {
    return buildSrcset(this.config, publicId, options);
  }

  /** Builds a transformation string from options (canonical order). */
  transformation(input: TransformationInput): string {
    return buildTransformation(input);
  }

  // -------------------------------------------------------------------------------------------
  // Uploads
  // -------------------------------------------------------------------------------------------

  /**
   * Uploads a file. Files larger than `chunkThreshold` (32 MiB) automatically use a resumable
   * session (`POST /upload/sessions` → `PUT …/parts/:n` → `POST …/complete`).
   */
  async upload(input: UploadInput, options: UploadOptions = {}): Promise<AssetDto> {
    const file = await normalizeUploadInput(input, options.filename, options.contentType);
    const threshold = options.chunkThreshold ?? this.config.chunkThreshold ?? DEFAULT_CHUNK_THRESHOLD;
    const resumable = options.sessionId ? true : options.resumable ?? file.size > threshold;
    if (resumable) return this.uploadResumable(file, options);

    const form = new FormData();
    if (options.signedParams) for (const [k, v] of Object.entries(options.signedParams)) form.append(k, v);
    else for (const [k, v] of uploadFields(options)) form.append(k, v);
    form.append('file', file.blob, file.filename);
    options.onProgress?.({ loaded: 0, total: file.size, ratio: 0 });
    const asset = await this.http.request<AssetDto>({ method: 'POST', path: '/upload', body: form, ...this.uploadAuth(options), signal: options.signal });
    options.onProgress?.({ loaded: file.size, total: file.size, ratio: 1 });
    return asset;
  }

  private uploadAuth(options: { uploadToken?: string; signedParams?: Record<string, string> }): Pick<RequestOptions, 'auth' | 'headers'> {
    if (options.signedParams) return { auth: 'none' };
    if (options.uploadToken) return { auth: 'none', headers: { 'X-Upload-Token': options.uploadToken } };
    const hasCredentials = !!(this.config.apiKey && this.config.apiSecret) || !!this.config.accessToken;
    if (this.config.uploadToken && !hasCredentials) return { auth: 'none', headers: { 'X-Upload-Token': this.config.uploadToken } };
    return {};
  }

  /** Uploads through a resumable session (also used to resume with `options.sessionId`). */
  async uploadResumable(fileOrInput: NormalizedFile | UploadInput, options: UploadOptions = {}): Promise<AssetDto> {
    const file =
      fileOrInput && typeof fileOrInput === 'object' && 'blob' in fileOrInput && 'filename' in fileOrInput
        ? (fileOrInput as NormalizedFile)
        : await normalizeUploadInput(fileOrInput as UploadInput, options.filename, options.contentType);
    const auth = this.uploadAuth(options);
    let session: UploadSessionDto;
    if (options.sessionId) {
      session = await this.getUploadSession(options.sessionId, auth);
      if (session.size !== file.size) throw new CloudMediaError(`Upload session ${session.id} expects ${session.size} bytes but the file has ${file.size}`);
      if (session.status !== 'ACTIVE') throw new CloudMediaError(`Upload session ${session.id} is ${session.status}`);
    } else {
      session = await this.http.request<UploadSessionDto>({
        method: 'POST',
        path: '/upload/sessions',
        json: sessionBody(file, options, options.partSize ?? this.config.partSize),
        ...auth,
        signal: options.signal,
      });
    }
    options.onSession?.(session);
    const done = new Set(session.uploadedParts ?? []);
    const partSize = session.partSize;
    const sizeOf = (n: number) => Math.min(file.size, n * partSize) - (n - 1) * partSize;
    let loaded = [...done].reduce((sum, n) => sum + sizeOf(n), 0);
    const report = () => options.onProgress?.({ loaded, total: file.size, ratio: file.size ? loaded / file.size : 1 });
    report();
    const pending = Array.from({ length: session.totalParts }, (_, i) => i + 1).filter((n) => !done.has(n));
    await runPool(pending, options.partConcurrency ?? this.config.partConcurrency ?? 3, async (partNumber) => {
      const start = (partNumber - 1) * partSize;
      const bytes = new Uint8Array(await file.blob.slice(start, Math.min(file.size, start + partSize)).arrayBuffer());
      await this.uploadPart(session.id, partNumber, bytes, { ...auth, signal: options.signal });
      loaded += bytes.length;
      report();
    });
    return this.http.request<AssetDto>({ method: 'POST', path: `/upload/sessions/${encodeURIComponent(session.id)}/complete`, ...auth, signal: options.signal });
  }

  /** Resumes an interrupted resumable upload. */
  resumeUpload(sessionId: string, input: UploadInput, options: Omit<UploadOptions, 'sessionId'> = {}): Promise<AssetDto> {
    return this.uploadResumable(input, { ...options, sessionId });
  }

  createUploadSession(input: { filename: string; size: number; partSize?: number } & UploadFieldOptions): Promise<UploadSessionDto> {
    const { filename, size, partSize, ...rest } = input;
    return this.http.request({ method: 'POST', path: '/upload/sessions', json: sessionBody({ filename, size }, rest, partSize) });
  }

  getUploadSession(sessionId: string, auth: Pick<RequestOptions, 'auth' | 'headers'> = {}): Promise<UploadSessionDto> {
    return this.http.request({ method: 'GET', path: `/upload/sessions/${encodeURIComponent(sessionId)}`, ...auth });
  }

  /** `PUT /upload/sessions/:id/parts/:n` with raw bytes and `X-Part-Sha256` (hex). */
  async uploadPart(sessionId: string, partNumber: number, bytes: Uint8Array, options: Pick<RequestOptions, 'auth' | 'headers' | 'signal'> = {}): Promise<UploadPartResult> {
    const digest = toHex(await sha256(bytes));
    return this.http.request({
      method: 'PUT',
      path: `/upload/sessions/${encodeURIComponent(sessionId)}/parts/${partNumber}`,
      body: bytes as BodyInit,
      auth: options.auth,
      headers: { ...options.headers, 'Content-Type': 'application/octet-stream', 'X-Part-Sha256': digest },
      signal: options.signal,
    });
  }

  completeUploadSession(sessionId: string): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/upload/sessions/${encodeURIComponent(sessionId)}/complete` });
  }

  abortUploadSession(sessionId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/upload/sessions/${encodeURIComponent(sessionId)}` });
  }

  /**
   * Uploads many files with bounded concurrency (each file uses `upload()`, so large files are
   * resumable). Never throws for individual files: inspect `error` on each result.
   */
  async uploadMany(inputs: ReadonlyArray<UploadInput | { file: UploadInput; options?: UploadOptions }>, options: UploadOptions & { concurrency?: number } = {}): Promise<BulkUploadResult[]> {
    const { concurrency = 3, ...shared } = options;
    const results: BulkUploadResult[] = new Array(inputs.length);
    await runPool(inputs, concurrency, async (item, index) => {
      const entry = item && typeof item === 'object' && 'file' in item ? item : { file: item as UploadInput, options: {} };
      const merged = { ...shared, ...entry.options };
      const filename = merged.filename ?? (typeof entry.file === 'string' ? entry.file.split(/[\\/]/).pop() : (entry.file as File)?.name) ?? `file-${index + 1}`;
      try {
        results[index] = { filename, asset: await this.upload(entry.file, merged) };
      } catch (err) {
        const e = err as CloudMediaError;
        results[index] = { filename, error: { statusCode: e.statusCode, message: e.message, requestId: e.requestId } };
      }
    });
    return results;
  }

  /** `POST /upload/bulk`: one request, many `files` parts (≤ 50, each below the single-request limit). */
  async uploadBulk(inputs: ReadonlyArray<UploadInput>, options: UploadFieldOptions & { uploadToken?: string; signal?: AbortSignal } = {}): Promise<{ results: BulkUploadResult[] }> {
    const form = new FormData();
    for (const [k, v] of uploadFields(options)) form.append(k, v);
    for (const input of inputs) {
      const file = await normalizeUploadInput(input);
      form.append('files', file.blob, file.filename);
    }
    return this.http.request({ method: 'POST', path: '/upload/bulk', body: form, ...this.uploadAuth(options), signal: options.signal });
  }

  /** `POST /upload/presigned`: short-lived token for browser uploads (call from your server). */
  createUploadToken(options: UploadTokenOptions = {}): Promise<UploadTokenResponse> {
    return this.http.request<UploadTokenResponse>({ method: 'POST', path: '/upload/presigned', json: options }).then((res) => ({
      ...res,
      header: res.header ?? 'X-Upload-Token',
      uploadUrl: res.uploadUrl ?? this.http.url('/upload'),
    }));
  }

  /**
   * Signs upload form fields (Cloudinary-style). Server-side only. Returns the fields plus
   * `api_key`, `timestamp` and `signature`; send them with the file to `POST /upload`.
   */
  signUploadParams(params: Record<string, SignableValue> = {}, timestamp?: number): Promise<SignedUploadParams> {
    return signUploadParams(this.config.apiKey, this.config.apiSecret, params, timestamp);
  }

  /** Synchronous (Node.js) `signUploadParams`. */
  signUploadParamsSync(params: Record<string, SignableValue> = {}, timestamp?: number): SignedUploadParams {
    return signUploadParamsSync(this.config.apiKey, this.config.apiSecret, params, timestamp);
  }

  // -------------------------------------------------------------------------------------------
  // Shortcuts
  // -------------------------------------------------------------------------------------------

  getJob(id: string): Promise<JobDto> {
    return this.jobs.get(id);
  }

  waitForJob(id: string, options?: WaitForJobOptions): Promise<JobDto> {
    return this.jobs.wait(id, options);
  }

  getUsage(params: { projectId?: string } = {}): Promise<UsageDto> {
    return this.usage.get(params);
  }
}

class Resource {
  constructor(protected readonly client: CloudMedia) {}
  protected get http(): HttpClient {
    return this.client.http;
  }
}

const id = (value: string) => encodeURIComponent(value);

export class AssetsResource extends Resource {
  list(params: ListAssetsParams = {}): Promise<Paginated<AssetDto>> {
    return this.http.request({ method: 'GET', path: '/assets', query: params as Record<string, QueryValue> });
  }

  /** Iterates over every matching asset, fetching pages lazily. */
  async *iterate(params: ListAssetsParams = {}): AsyncGenerator<AssetDto, void, undefined> {
    let page = params.page ?? 1;
    for (;;) {
      const result = await this.list({ ...params, page, pageSize: params.pageSize ?? 100 });
      for (const item of result.items) yield item;
      if (page >= result.totalPages || result.items.length === 0) return;
      page += 1;
    }
  }

  /** Collects every matching asset (careful with very large libraries). */
  async listAll(params: ListAssetsParams = {}): Promise<AssetDto[]> {
    const out: AssetDto[] = [];
    for await (const asset of this.iterate(params)) out.push(asset);
    return out;
  }

  get(assetId: string): Promise<AssetDto> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}` });
  }

  /** Rename / move / re-id / retag / edit metadata / change access. */
  update(assetId: string, input: UpdateAssetInput): Promise<AssetDto> {
    return this.http.request({ method: 'PATCH', path: `/assets/${id(assetId)}`, json: input });
  }

  rename(assetId: string, filename: string): Promise<AssetDto> {
    return this.update(assetId, { filename });
  }

  move(assetId: string, folderId: string | null): Promise<AssetDto> {
    return this.update(assetId, { folderId });
  }

  setTags(assetId: string, tags: string[]): Promise<AssetDto> {
    return this.update(assetId, { tags });
  }

  /** Moves the asset to the recycle bin. */
  delete(assetId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/assets/${id(assetId)}` });
  }

  /** Permanently deletes (`?permanent=true`). */
  purge(assetId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/assets/${id(assetId)}`, query: { permanent: true } });
  }

  restore(assetId: string): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/restore` });
  }

  publish(assetId: string): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/publish` });
  }

  unpublish(assetId: string): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/unpublish` });
  }

  share(assetId: string, options: ShareOptions = {}): Promise<ShareLinkDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/share`, json: options });
  }

  listShares(assetId: string): Promise<ShareLinkDto[]> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/shares` });
  }

  revokeShare(shareId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/shares/${id(shareId)}` });
  }

  /** Server-issued signed URL (`POST /assets/:id/signed-url`). For local signing use `client.signedUrl()`. */
  signedUrl(assetId: string, options: { expiresIn?: number; transformation?: TransformationInput } = {}): Promise<SignedUrlResponse> {
    const body: Record<string, unknown> = {};
    if (options.expiresIn !== undefined) body.expiresIn = options.expiresIn;
    if (options.transformation !== undefined) body.transformation = buildTransformation(options.transformation);
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/signed-url`, json: body });
  }

  /** Renders (and caches) a derivative: `POST /assets/:id/transform`. */
  transform(assetId: string, transformation: TransformationInput): Promise<TransformResult> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/transform`, json: { transformation: buildTransformation(transformation) } });
  }

  versions(assetId: string): Promise<AssetVersionDto[]> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/versions` });
  }

  restoreVersion(assetId: string, version: number): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/versions/${version}/restore` });
  }

  /** Replaces the file content (`PUT /assets/:id/file`), keeping the public URL; creates a version. */
  async replaceFile(assetId: string, input: UploadInput, options: { comment?: string; filename?: string; contentType?: string; signal?: AbortSignal } = {}): Promise<AssetDto> {
    const file = await normalizeUploadInput(input, options.filename, options.contentType);
    const form = new FormData();
    if (options.comment) form.append('comment', options.comment);
    form.append('file', file.blob, file.filename);
    return this.http.request({ method: 'PUT', path: `/assets/${id(assetId)}/file`, body: form, signal: options.signal });
  }

  copy(assetId: string, options: { folderId?: string; publicId?: string } = {}): Promise<AssetDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/copy`, json: options });
  }

  favorite(assetId: string): Promise<void> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/favorite` });
  }

  unfavorite(assetId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/assets/${id(assetId)}/favorite` });
  }

  embed(assetId: string): Promise<EmbedDto> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/embed` });
  }

  derivatives(assetId: string): Promise<unknown[]> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/derivatives` });
  }

  /** Queues AI operations (`tag`, `caption`, `ocr`, `moderate`, `embed`, `remove_background`, `quality`, `detect`). */
  analyze(assetId: string, operations: string[]): Promise<JobDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/ai`, json: { operations } });
  }

  /** Queues a video job (`transcode`, `hls`, `thumbnails`, `extract_audio`). */
  processVideo(assetId: string, operation: string, options: Record<string, unknown> = {}): Promise<JobDto> {
    return this.http.request({ method: 'POST', path: `/assets/${id(assetId)}/video`, json: { ...options, operation } });
  }

  /** `POST /assets/bulk`. */
  bulk(action: BulkAction, ids: string[], options: { folderId?: string; tags?: string[] } = {}): Promise<BulkActionResult> {
    return this.http.request({ method: 'POST', path: '/assets/bulk', json: { action, ids, ...options } });
  }

  /** Original bytes (`GET /assets/:id/download`). */
  download(assetId: string, options: { signal?: AbortSignal } = {}): Promise<ArrayBuffer> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/download`, responseType: 'arrayBuffer', signal: options.signal });
  }

  /** Streaming download: the raw `Response` (use `response.body`). */
  downloadResponse(assetId: string, options: { signal?: AbortSignal } = {}): Promise<Response> {
    return this.http.request({ method: 'GET', path: `/assets/${id(assetId)}/download`, responseType: 'response', signal: options.signal });
  }

  /** ZIP of several assets (`POST /assets/bulk/download`), as a streaming `Response`. */
  bulkDownload(ids: string[], options: { signal?: AbortSignal } = {}): Promise<Response> {
    return this.http.request({ method: 'POST', path: '/assets/bulk/download', json: { ids }, responseType: 'response', signal: options.signal });
  }

  duplicates(params: { projectId?: string } = {}): Promise<unknown[]> {
    return this.http.request({ method: 'GET', path: '/assets/duplicates', query: params });
  }

  tags(params: { projectId?: string } = {}): Promise<Array<{ tag: string; count: number }>> {
    return this.http.request({ method: 'GET', path: '/tags', query: params });
  }
}

export class FoldersResource extends Resource {
  /** `parentId: 'root'` for top level; omit for all folders. */
  list(params: { projectId?: string; parentId?: string } = {}): Promise<FolderDto[]> {
    return this.http.request({ method: 'GET', path: '/folders', query: params });
  }

  /** `{ name, parentId? }` or `{ path: 'a/b/c' }` (creates intermediate folders). */
  create(input: { projectId?: string; name: string; parentId?: string } | { projectId?: string; path: string }): Promise<FolderDto> {
    return this.http.request({ method: 'POST', path: '/folders', json: input });
  }

  /** Rename / move. */
  update(folderId: string, input: { name?: string; parentId?: string | null }): Promise<FolderDto> {
    return this.http.request({ method: 'PATCH', path: `/folders/${id(folderId)}`, json: input });
  }

  /** Deletes the folder; contained assets go to the recycle bin. */
  delete(folderId: string): Promise<void> {
    return this.http.request({ method: 'DELETE', path: `/folders/${id(folderId)}` });
  }
}

export class JobsResource extends Resource {
  list(params: { projectId?: string; status?: JobStatus; type?: string; page?: number; pageSize?: number } = {}): Promise<Paginated<JobDto>> {
    return this.http.request({ method: 'GET', path: '/jobs', query: params });
  }

  get(jobId: string): Promise<JobDto> {
    return this.http.request({ method: 'GET', path: `/jobs/${id(jobId)}` });
  }

  retry(jobId: string): Promise<JobDto> {
    return this.http.request({ method: 'POST', path: `/jobs/${id(jobId)}/retry` });
  }

  cancel(jobId: string): Promise<JobDto> {
    return this.http.request({ method: 'POST', path: `/jobs/${id(jobId)}/cancel` });
  }

  /** Polls until the job is COMPLETED, FAILED or CANCELLED and returns it. Throws a TimeoutError-like CloudMediaError on timeout. */
  async wait(jobId: string, options: WaitForJobOptions = {}): Promise<JobDto> {
    const interval = options.interval ?? 1000;
    const deadline = Date.now() + (options.timeout ?? 300_000);
    for (;;) {
      const job = await this.get(jobId);
      options.onProgress?.(job);
      if (TERMINAL_JOB_STATES.has(job.status)) return job;
      if (Date.now() + interval > deadline) throw new CloudMediaError(`Timed out waiting for job ${jobId} (status ${job.status})`, { details: { job } });
      await new Promise<void>((resolve, reject) => {
        if (options.signal?.aborted) return reject(options.signal.reason);
        const timer = setTimeout(resolve, interval);
        options.signal?.addEventListener('abort', () => (clearTimeout(timer), reject(options.signal?.reason)), { once: true });
      });
    }
  }
}

export class UsageResource extends Resource {
  get(params: { projectId?: string } = {}): Promise<UsageDto> {
    return this.http.request({ method: 'GET', path: '/usage', query: params });
  }
}
