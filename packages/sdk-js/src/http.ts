/** Fetch-based transport: auth, timeouts, retries (429/5xx/network) honouring Retry-After. */

import { apiErrorFor, CloudMediaApiError, ConnectionError, retryAfterSeconds, TimeoutError } from './errors.js';
import { base64 } from './crypto.js';

export const SDK_VERSION = '1.0.0';

export type QueryValue = string | number | boolean | Date | ReadonlyArray<string | number> | undefined | null;

export interface HttpConfig {
  apiUrl: string;
  apiKey?: string;
  apiSecret?: string;
  /** Dashboard access token (Bearer) — alternative to API credentials. */
  accessToken?: string;
  /** Per-attempt timeout in ms. */
  timeout: number;
  maxRetries: number;
  /** Upper bound for a single back-off / Retry-After wait (ms). Longer server waits are not retried. */
  maxRetryDelay: number;
  fetch: typeof fetch;
  headers?: Record<string, string>;
}

export interface RequestOptions {
  method: string;
  path: string;
  query?: Record<string, QueryValue>;
  /** JSON body (serialised) or a raw body (FormData, Blob, bytes). */
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  /** 'credentials' (default): Basic auth; 'none': no Authorization header. */
  auth?: 'credentials' | 'none';
  responseType?: 'json' | 'arrayBuffer' | 'response';
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
}

// Only Node-like runtimes get a User-Agent: in browsers/workers it would add a CORS preflight header.
const isNodeLike = !!(globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;

export function apiBase(apiUrl: string): string {
  const trimmed = apiUrl.replace(/\/+$/, '');
  return /\/api\/v1$/.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}

export function encodeQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    const str = value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join(',') : String(value);
    if (str === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(str)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** Exponential back-off with jitter: 0.5s, 1s, 2s, … capped. */
export function backoffDelay(attempt: number, maxDelay: number): number {
  const base = Math.min(maxDelay, 500 * 2 ** attempt);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

export async function errorFromResponse(response: Response): Promise<CloudMediaApiError> {
  const headers = headersToRecord(response.headers);
  const text = await response.text().catch(() => '');
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  const envelope = (body && typeof body === 'object' ? body : {}) as { message?: unknown; error?: unknown; requestId?: unknown; details?: unknown };
  const message =
    typeof envelope.message === 'string' && envelope.message
      ? envelope.message
      : typeof body === 'string' && body
        ? body.slice(0, 500)
        : `HTTP ${response.status}`;
  return apiErrorFor(response.status, message, {
    error: typeof envelope.error === 'string' ? envelope.error : response.statusText,
    requestId: (typeof envelope.requestId === 'string' ? envelope.requestId : undefined) ?? headers['x-request-id'],
    details: envelope.details,
    headers,
    body,
  });
}

export class HttpClient {
  constructor(readonly config: HttpConfig) {}

  url(path: string, query?: Record<string, QueryValue>): string {
    return apiBase(this.config.apiUrl) + path + encodeQuery(query);
  }

  authHeaders(): Record<string, string> {
    const { apiKey, apiSecret, accessToken } = this.config;
    if (apiKey && apiSecret) return { Authorization: `Basic ${base64(`${apiKey}:${apiSecret}`)}` };
    if (accessToken) return { Authorization: `Bearer ${accessToken}` };
    return {};
  }

  async request<T>(options: RequestOptions): Promise<T> {
    const response = await this.send(options);
    const type = options.responseType ?? 'json';
    if (type === 'response') return response as unknown as T;
    if (type === 'arrayBuffer') return (await response.arrayBuffer()) as unknown as T;
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('json') || /^[[{"]/.test(text.trimStart())) {
      try {
        return JSON.parse(text) as T;
      } catch {
        /* fall through */
      }
    }
    return text as unknown as T;
  }

  /** Sends with retries and returns a successful Response (body unread). Throws typed errors otherwise. */
  async send(options: RequestOptions): Promise<Response> {
    const maxRetries = options.maxRetries ?? this.config.maxRetries;
    const headers: Record<string, string> = { Accept: 'application/json', ...this.config.headers };
    if (isNodeLike) headers['User-Agent'] = `cloudmedia-js/${SDK_VERSION}`;
    if (options.auth !== 'none') Object.assign(headers, this.authHeaders());
    let body: BodyInit | undefined = options.body;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    }
    Object.assign(headers, options.headers);
    const url = this.url(options.path, options.query);

    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timeoutMs = options.timeout ?? this.config.timeout;
      let timedOut = false;
      const timer = timeoutMs > 0 ? setTimeout(() => ((timedOut = true), controller.abort()), timeoutMs) : undefined;
      const onAbort = () => controller.abort(options.signal?.reason);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      let response: Response;
      try {
        response = await this.config.fetch(url, { method: options.method, headers, body, signal: controller.signal });
      } catch (err) {
        if (options.signal?.aborted) throw err;
        const error = timedOut
          ? new TimeoutError(`Request timed out after ${timeoutMs} ms: ${options.method} ${options.path}`, { cause: err })
          : new ConnectionError(`Network error: ${options.method} ${options.path}: ${(err as Error)?.message ?? err}`, { cause: err });
        if (attempt < maxRetries) {
          await sleep(backoffDelay(attempt, this.config.maxRetryDelay), options.signal);
          continue;
        }
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
      }
      if (response.ok) return response;
      const error = await errorFromResponse(response);
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < maxRetries) {
        const after = retryAfterSeconds(error.headers, error.details);
        const delay = after !== undefined ? after * 1000 : backoffDelay(attempt, this.config.maxRetryDelay);
        if (delay <= this.config.maxRetryDelay) {
          await sleep(delay, options.signal);
          continue;
        }
      }
      throw error;
    }
  }
}
