/** Error hierarchy. Every error thrown by the SDK is a `CloudMediaError`. */

export class CloudMediaError extends Error {
  /** HTTP status code, or 0 when no response was received (network error, timeout, local validation). */
  readonly statusCode: number;
  /** Request id from the error envelope or the `X-Request-Id` response header. */
  readonly requestId?: string;
  /** Machine-readable details from the error envelope (validation messages, `retryAfterSeconds`, …). */
  readonly details?: unknown;

  constructor(message: string, init: { statusCode?: number; requestId?: string; details?: unknown; cause?: unknown } = {}) {
    super(message);
    this.name = 'CloudMediaError';
    this.statusCode = init.statusCode ?? 0;
    this.requestId = init.requestId;
    this.details = init.details;
    if (init.cause !== undefined) (this as { cause?: unknown }).cause = init.cause;
  }
}

/** The API answered with a non-2xx status. */
export class CloudMediaApiError extends CloudMediaError {
  /** Reason phrase from the envelope (`"Not Found"`, …). */
  readonly error: string;
  readonly headers: Record<string, string>;
  /** Parsed response body (envelope or raw text). */
  readonly body: unknown;

  constructor(message: string, init: { statusCode: number; error?: string; requestId?: string; details?: unknown; headers?: Record<string, string>; body?: unknown }) {
    super(message, init);
    this.name = 'CloudMediaApiError';
    this.error = init.error ?? '';
    this.headers = init.headers ?? {};
    this.body = init.body;
  }
}

export class ValidationError extends CloudMediaApiError {
  override name = 'ValidationError';
}
export class AuthenticationError extends CloudMediaApiError {
  override name = 'AuthenticationError';
}
export class PermissionDeniedError extends CloudMediaApiError {
  override name = 'PermissionDeniedError';
}
export class NotFoundError extends CloudMediaApiError {
  override name = 'NotFoundError';
}
export class ConflictError extends CloudMediaApiError {
  override name = 'ConflictError';
}
export class PayloadTooLargeError extends CloudMediaApiError {
  override name = 'PayloadTooLargeError';
}
export class RateLimitError extends CloudMediaApiError {
  override name = 'RateLimitError';
  /** Seconds the server asked us to wait, when known. */
  get retryAfter(): number | undefined {
    return retryAfterSeconds(this.headers, this.details);
  }
}
export class ServerError extends CloudMediaApiError {
  override name = 'ServerError';
}

/** No response: DNS/TCP/TLS failure or aborted request. */
export class ConnectionError extends CloudMediaError {
  override name = 'ConnectionError';
}
export class TimeoutError extends ConnectionError {
  override name = 'TimeoutError';
}

/** Invalid transformation options (raised locally, before any request). */
export class TransformationError extends CloudMediaError {
  override name = 'TransformationError';
}

/** Webhook signature missing, malformed, expired or not matching. */
export class WebhookSignatureError extends CloudMediaError {
  override name = 'WebhookSignatureError';
}

/** Misconfiguration (missing credentials, secret in a browser, …). */
export class ConfigurationError extends CloudMediaError {
  override name = 'ConfigurationError';
}

/** Builds the typed error for an HTTP status. */
export function apiErrorFor(statusCode: number, message: string, init: Omit<ConstructorParameters<typeof CloudMediaApiError>[1], 'statusCode'>): CloudMediaApiError {
  const args = { ...init, statusCode };
  if (statusCode === 400 || statusCode === 422) return new ValidationError(message, args);
  if (statusCode === 401) return new AuthenticationError(message, args);
  if (statusCode === 403) return new PermissionDeniedError(message, args);
  if (statusCode === 404) return new NotFoundError(message, args);
  if (statusCode === 409) return new ConflictError(message, args);
  if (statusCode === 413) return new PayloadTooLargeError(message, args);
  if (statusCode === 429) return new RateLimitError(message, args);
  if (statusCode >= 500) return new ServerError(message, args);
  return new CloudMediaApiError(message, args);
}

/** Seconds to wait from `Retry-After` (delta-seconds or HTTP date) or `details.retryAfterSeconds`. */
export function retryAfterSeconds(headers: Record<string, string>, details?: unknown, now = Date.now()): number | undefined {
  const raw = headers['retry-after'];
  if (raw !== undefined && raw.trim() !== '') {
    const value = raw.trim();
    if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
    const date = Date.parse(value);
    if (!Number.isNaN(date)) return Math.max(0, (date - now) / 1000);
  }
  if (details && typeof details === 'object' && 'retryAfterSeconds' in details) {
    const n = Number((details as { retryAfterSeconds: unknown }).retryAfterSeconds);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}
