/**
 * Server-side signing helpers. API secrets must never be shipped to browsers or mobile apps:
 * sign on your backend and hand the signed fields (or an upload token) to the client.
 */

import { ConfigurationError, WebhookSignatureError } from './errors.js';
import { concatBytes, hmacSha256, hmacSha256Sync, timingSafeEqualString, toHex, utf8 } from './crypto.js';
import type { WebhookEvent } from './types.js';

export type SignableValue = string | number | boolean | ReadonlyArray<string | number> | undefined | null;

/** Converts a form value to the exact string that is sent (arrays → comma list, booleans → true/false). */
export function formValue(value: SignableValue): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value.map(String).join(',');
  return String(value);
}

/**
 * Canonical string covered by a signed-upload signature: all fields except `file`, `api_key`,
 * `signature` (and empty values), sorted by key, joined as `k1=v1&k2=v2`.
 * Copied from packages/shared/src/delivery-url.ts (`uploadSignaturePayload`).
 */
export function uploadSignaturePayload(params: Record<string, SignableValue>): string {
  const flat: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(params)) flat[k] = formValue(v);
  return Object.keys(flat)
    .filter((k) => flat[k] !== undefined && flat[k] !== '' && !['file', 'signature', 'api_key'].includes(k))
    .sort()
    .map((k) => `${k}=${flat[k]}`)
    .join('&');
}

export interface SignedUploadParams {
  api_key: string;
  timestamp: string;
  signature: string;
  [field: string]: string;
}

function prepareUploadSignature(apiKey: string | undefined, apiSecret: string | undefined, params: Record<string, SignableValue>, timestamp?: number) {
  if (!apiKey || !apiSecret) throw new ConfigurationError('signUploadParams needs apiKey and apiSecret (server-side only)');
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const s = formValue(v);
    if (s !== undefined && s !== '' && k !== 'file' && k !== 'signature' && k !== 'api_key') fields[k] = s;
  }
  fields.timestamp = String(Math.floor(timestamp ?? (fields.timestamp ? Number(fields.timestamp) : Date.now() / 1000)));
  return { fields, payload: uploadSignaturePayload(fields) };
}

/** Synchronous (Node.js) variant of `signUploadParams`. */
export function signUploadParamsSync(apiKey: string | undefined, apiSecret: string | undefined, params: Record<string, SignableValue>, timestamp?: number): SignedUploadParams {
  const { fields, payload } = prepareUploadSignature(apiKey, apiSecret, params, timestamp);
  return { ...fields, api_key: apiKey as string, timestamp: fields.timestamp as string, signature: toHex(hmacSha256Sync(apiSecret as string, payload)) };
}

/**
 * Returns the form fields for a Cloudinary-style signed upload:
 * `signature = hex(HMAC_SHA256(api_secret, "k1=v1&k2=v2…"))` + `api_key` + `timestamp`.
 */
export async function signUploadParams(apiKey: string | undefined, apiSecret: string | undefined, params: Record<string, SignableValue>, timestamp?: number): Promise<SignedUploadParams> {
  const { fields, payload } = prepareUploadSignature(apiKey, apiSecret, params, timestamp);
  return { ...fields, api_key: apiKey as string, timestamp: fields.timestamp as string, signature: toHex(await hmacSha256(apiSecret as string, payload)) };
}

// ---------------------------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------------------------

export const WEBHOOK_SIGNATURE_HEADER = 'X-CloudMedia-Signature';
export const DEFAULT_WEBHOOK_TOLERANCE = 300;

export interface WebhookVerifyOptions {
  /** Maximum age (and clock skew) in seconds. Default 300. */
  tolerance?: number;
  /** Current time in unix seconds (for tests). */
  now?: number;
}

export interface ParsedSignatureHeader {
  timestamp: number;
  signatures: string[];
}

/** Parses `t=<unix>,v1=<hex>[,v1=<hex>…]`. Returns null when malformed. */
export function parseWebhookSignatureHeader(header: string | null | undefined): ParsedSignatureHeader | null {
  if (!header) return null;
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't' && /^\d{1,12}$/.test(value)) timestamp = Number(value);
    else if (key === 'v1' && /^[0-9a-fA-F]{64}$/.test(value)) signatures.push(value.toLowerCase());
  }
  if (timestamp === undefined || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function webhookPayload(timestamp: number, rawBody: string | Uint8Array): Uint8Array {
  return concatBytes(utf8(`${timestamp}.`), utf8(rawBody));
}

function checkWebhook(header: string | null | undefined, options: WebhookVerifyOptions): ParsedSignatureHeader {
  const parsed = parseWebhookSignatureHeader(header);
  if (!parsed) throw new WebhookSignatureError(`Missing or malformed ${WEBHOOK_SIGNATURE_HEADER} header`);
  const tolerance = options.tolerance ?? DEFAULT_WEBHOOK_TOLERANCE;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - parsed.timestamp) > tolerance) throw new WebhookSignatureError('Webhook timestamp is outside the tolerance window');
  return parsed;
}

function matches(expected: string, parsed: ParsedSignatureHeader): boolean {
  let ok = false;
  for (const sig of parsed.signatures) ok = timingSafeEqualString(expected, sig) || ok;
  return ok;
}

/**
 * Verifies `X-CloudMedia-Signature: t=<unix>,v1=<hex>` where
 * `v1 = hex(HMAC_SHA256(secret, "<t>.<rawBody>"))`. Pass the raw request body exactly as received
 * (string or bytes), not re-serialised JSON. Throws `WebhookSignatureError` when invalid.
 */
export async function assertValidWebhook(rawBody: string | Uint8Array, header: string | null | undefined, secret: string, options: WebhookVerifyOptions = {}): Promise<void> {
  if (!secret) throw new ConfigurationError('Webhook secret is required');
  const parsed = checkWebhook(header, options);
  const expected = toHex(await hmacSha256(secret, webhookPayload(parsed.timestamp, rawBody)));
  if (!matches(expected, parsed)) throw new WebhookSignatureError('Webhook signature does not match');
}

/** Boolean variant of `assertValidWebhook`. */
export async function verifyWebhookSignature(rawBody: string | Uint8Array, header: string | null | undefined, secret: string, options: WebhookVerifyOptions = {}): Promise<boolean> {
  try {
    await assertValidWebhook(rawBody, header, secret, options);
    return true;
  } catch (err) {
    if (err instanceof WebhookSignatureError) return false;
    throw err;
  }
}

/** Synchronous (Node.js) variant of `verifyWebhookSignature`. */
export function verifyWebhookSignatureSync(rawBody: string | Uint8Array, header: string | null | undefined, secret: string, options: WebhookVerifyOptions = {}): boolean {
  if (!secret) throw new ConfigurationError('Webhook secret is required');
  let parsed: ParsedSignatureHeader;
  try {
    parsed = checkWebhook(header, options);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return false;
    throw err;
  }
  return matches(toHex(hmacSha256Sync(secret, webhookPayload(parsed.timestamp, rawBody))), parsed);
}

/** Verifies the signature and parses the JSON event. Throws `WebhookSignatureError` when invalid. */
export async function constructWebhookEvent<T = Record<string, unknown>>(rawBody: string | Uint8Array, header: string | null | undefined, secret: string, options: WebhookVerifyOptions = {}): Promise<WebhookEvent<T>> {
  await assertValidWebhook(rawBody, header, secret, options);
  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody);
  try {
    return JSON.parse(text) as WebhookEvent<T>;
  } catch (err) {
    throw new WebhookSignatureError('Webhook body is not valid JSON', { cause: err });
  }
}

/** Builds a signature header (useful to test your webhook endpoint). Node.js or WebCrypto. */
export async function signWebhookPayload(rawBody: string | Uint8Array, secret: string, timestamp = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${timestamp},v1=${toHex(await hmacSha256(secret, webhookPayload(timestamp, rawBody)))}`;
}
