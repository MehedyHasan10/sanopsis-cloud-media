/**
 * Browser client for the CloudMedia REST API (`${API_URL}/api/v1`).
 *
 * - The access token lives in module memory only (never in Web Storage).
 * - Every request sends `credentials: 'include'` and `Authorization: Bearer <token>`.
 * - A 401 triggers one refresh (`POST /auth/refresh`, cookie-based) and a single retry. Concurrent
 *   401s share one in-flight refresh, and refreshes are serialised across tabs with the Web Locks
 *   API so two tabs never present the same rotating refresh cookie at once (reuse detection
 *   would revoke the session family).
 */

import type { ApiError, AuthTokens } from '@cloudmedia/shared';

export type QueryValue = string | number | boolean | null | undefined | readonly string[];
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  /** JSON-serialisable body, FormData, Blob or string. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Sends `X-Project-Id` (project-scoped endpoints). */
  projectId?: string | null;
  signal?: AbortSignal;
  /** Attach the bearer token (default true). */
  auth?: boolean;
  /** Refresh and retry once on 401 (default true). */
  retryOn401?: boolean;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly error: string;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(payload: { status: number; error?: string; message: string; requestId?: string; details?: unknown }) {
    super(payload.message);
    this.name = 'ApiRequestError';
    this.status = payload.status;
    this.error = payload.error ?? 'Error';
    this.requestId = payload.requestId;
    this.details = payload.details;
  }

  /** `details.code` when the server supplied one (e.g. EMAIL_NOT_VERIFIED). */
  get code(): string | undefined {
    const d = this.details;
    if (d && typeof d === 'object' && 'code' in d && typeof (d as { code: unknown }).code === 'string') {
      return (d as { code: string }).code;
    }
    return undefined;
  }
}

export function isApiError(err: unknown): err is ApiRequestError {
  return err instanceof ApiRequestError;
}

type SessionListener = (tokens: AuthTokens | null) => void;

let baseUrl = '';
let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let refreshInFlight: Promise<AuthTokens> | null = null;
const listeners = new Set<SessionListener>();

export function configureApi(options: { apiUrl: string }): void {
  baseUrl = `${options.apiUrl.replace(/\/+$/, '')}/api/v1`;
}

export function apiBaseUrl(): string {
  return baseUrl;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getAccessTokenExpiresAt(): number {
  return accessTokenExpiresAt;
}

/** Stores a freshly issued session and notifies listeners (AuthProvider). */
export function setSession(tokens: AuthTokens | null): void {
  accessToken = tokens?.accessToken ?? null;
  accessTokenExpiresAt = tokens ? Date.now() + tokens.expiresIn * 1000 : 0;
  for (const listener of listeners) listener(tokens);
}

export function onSessionChange(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function buildUrl(path: string, query?: Query): string {
  const url = path.startsWith('http') ? path : `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
}

async function parseError(res: Response): Promise<ApiRequestError> {
  let payload: Partial<ApiError> | null = null;
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      payload = JSON.parse(text) as Partial<ApiError>;
    } catch {
      payload = null;
    }
  }
  const rawMessage: unknown = payload ? (payload as { message?: unknown }).message : undefined;
  const message =
    (typeof rawMessage === 'string' && rawMessage) ||
    (Array.isArray(rawMessage) ? rawMessage.map(String).join('; ') : '') ||
    (text && text.length < 300 ? text : '') ||
    res.statusText ||
    `Request failed with status ${res.status}`;
  return new ApiRequestError({
    status: res.status,
    error: payload?.error ?? res.statusText,
    message,
    requestId: payload?.requestId ?? res.headers.get('x-request-id') ?? undefined,
    details: payload?.details,
  });
}

function apiOriginLabel(): string {
  try {
    return baseUrl ? ` at ${new URL(baseUrl, typeof window !== 'undefined' ? window.location.href : undefined).origin}` : '';
  } catch {
    return '';
  }
}

function networkError(err: unknown): ApiRequestError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new ApiRequestError({ status: 0, error: 'Aborted', message: 'The request was cancelled' });
  }
  return new ApiRequestError({
    status: 0,
    error: 'NetworkError',
    message: `Could not reach the API${apiOriginLabel()}. Check your connection and try again.`,
  });
}

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks?.request) return locks.request('cloudmedia-auth-refresh', fn) as Promise<T>;
  return fn();
}

async function doRefresh(): Promise<AuthTokens> {
  return withRefreshLock(async () => {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { Accept: 'application/json' } });
    } catch (err) {
      throw networkError(err);
    }
    if (!res.ok) throw await parseError(res);
    return (await res.json()) as AuthTokens;
  });
}

/**
 * Rotates the refresh cookie and stores the new access token. Concurrent callers share one
 * request. On failure the session is cleared (listeners receive null) and the error rethrown,
 * except for network errors, which leave the current session untouched.
 */
export function refreshSession(): Promise<AuthTokens> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh()
      .then((tokens) => {
        setSession(tokens);
        return tokens;
      })
      .catch((err: unknown) => {
        if (!(err instanceof ApiRequestError && err.status === 0)) setSession(null);
        throw err;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function encodeBody(body: unknown, headers: Headers): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (body instanceof FormData || body instanceof Blob || body instanceof URLSearchParams || typeof body === 'string' || body instanceof ArrayBuffer) {
    return body as BodyInit;
  }
  headers.set('Content-Type', 'application/json');
  return JSON.stringify(body);
}

/** Low-level fetch with auth + one refresh-and-retry on 401. Returns the raw Response (ok or not). */
export async function rawRequest(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
  const { query, body, projectId, signal, auth = true, retryOn401 = true } = options;
  const url = buildUrl(path, query);
  const send = async () => {
    const headers = new Headers({ Accept: 'application/json', ...options.headers });
    if (auth && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (projectId) headers.set('X-Project-Id', projectId);
    const init: RequestInit = { method, headers, credentials: 'include', signal, body: encodeBody(body, headers) };
    try {
      return await fetch(url, init);
    } catch (err) {
      throw networkError(err);
    }
  };
  let res = await send();
  if (res.status === 401 && auth && retryOn401 && !path.startsWith('/auth/')) {
    try {
      await refreshSession();
    } catch {
      return res;
    }
    res = await send();
  }
  return res;
}

async function request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  const res = await rawRequest(method, path, options);
  if (!res.ok) throw await parseError(res);
  if (res.status === 204 || res.status === 205) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return (await res.json()) as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] ?? null;
}

export interface UploadOptions extends Omit<RequestOptions, 'body'> {
  method?: 'POST' | 'PUT';
  /** Called with bytes sent / total bytes. */
  onProgress?: (loaded: number, total: number) => void;
}

function xhrOnce<T>(method: string, url: string, body: XMLHttpRequestBodyInit, options: UploadOptions): Promise<{ status: number; data: T | ApiRequestError }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    if (options.auth !== false && accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    if (options.projectId) xhr.setRequestHeader('X-Project-Id', options.projectId);
    for (const [k, v] of Object.entries(options.headers ?? {})) xhr.setRequestHeader(k, v);
    if (options.onProgress) {
      xhr.upload.onprogress = (e) => options.onProgress?.(e.loaded, e.lengthComputable ? e.total : 0);
    }
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    xhr.onabort = () => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(new ApiRequestError({ status: 0, error: 'Aborted', message: 'Upload cancelled' }));
    };
    xhr.onerror = () => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(networkError(new TypeError('xhr')));
    };
    xhr.onload = () => {
      options.signal?.removeEventListener('abort', onAbort);
      const text = xhr.responseText;
      let json: unknown = undefined;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ status: xhr.status, data: json as T });
        return;
      }
      const payload = (json ?? {}) as Partial<ApiError>;
      resolve({
        status: xhr.status,
        data: new ApiRequestError({
          status: xhr.status,
          error: payload.error ?? xhr.statusText,
          message: (typeof payload.message === 'string' && payload.message) || xhr.statusText || `Upload failed with status ${xhr.status}`,
          requestId: payload.requestId ?? xhr.getResponseHeader('x-request-id') ?? undefined,
          details: payload.details,
        }),
      });
    };
    if (options.signal?.aborted) {
      reject(new ApiRequestError({ status: 0, error: 'Aborted', message: 'Upload cancelled' }));
      return;
    }
    xhr.send(body);
  });
}

/** Upload with progress events (XMLHttpRequest). Refreshes and retries once on 401. */
async function upload<T>(path: string, body: FormData | Blob, options: UploadOptions = {}): Promise<T> {
  const method = options.method ?? 'POST';
  const url = buildUrl(path, options.query);
  let result = await xhrOnce<T>(method, url, body, options);
  if (result.status === 401 && options.auth !== false && options.retryOn401 !== false) {
    try {
      await refreshSession();
      result = await xhrOnce<T>(method, url, body, options);
    } catch {
      /* keep the 401 */
    }
  }
  if (result.data instanceof ApiRequestError) throw result.data;
  return result.data as T;
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT', path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH', path, { ...options, body }),
  delete: <T = void>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
  /** Arbitrary method; used by the API testing console. */
  request,
  upload,
  /** Fetches a binary response (QR codes, ZIPs, exports) with auth. */
  async blob(path: string, options: RequestOptions & { method?: string } = {}): Promise<{ blob: Blob; filename: string | null; contentType: string }> {
    const res = await rawRequest(options.method ?? 'GET', path, options);
    if (!res.ok) throw await parseError(res);
    return {
      blob: await res.blob(),
      filename: filenameFromDisposition(res.headers.get('content-disposition')),
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
    };
  },
  raw: rawRequest,
};

export type Api = typeof api;
