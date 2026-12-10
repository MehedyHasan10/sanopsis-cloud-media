/**
 * Minimal crypto helpers: `node:crypto` when running on Node.js (synchronous), WebCrypto
 * (`crypto.subtle`, asynchronous) everywhere else. No static `node:` imports, so bundlers for
 * browsers / edge runtimes never see Node built-ins.
 */

import { ConfigurationError } from './errors.js';

interface NodeHmac {
  update(data: string | Uint8Array): NodeHmac;
  digest(): Uint8Array;
}
interface NodeCryptoModule {
  createHmac(algorithm: string, key: string | Uint8Array): NodeHmac;
  createHash(algorithm: string): NodeHmac;
  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

let nodeCryptoCache: NodeCryptoModule | null | undefined;

/** `node:crypto` via `process.getBuiltinModule` (Node >= 20.16 / 22.3), or undefined. */
export function nodeCrypto(): NodeCryptoModule | undefined {
  if (nodeCryptoCache === undefined) {
    nodeCryptoCache = (getBuiltin('node:crypto') as NodeCryptoModule | undefined) ?? null;
  }
  return nodeCryptoCache ?? undefined;
}

/** Loads a Node built-in without a static import (invisible to bundlers). */
export function getBuiltin(id: string): unknown {
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  if (proc && typeof proc.getBuiltinModule === 'function') {
    try {
      return proc.getBuiltinModule(id);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const encoder = new TextEncoder();

export function utf8(data: string | Uint8Array): Uint8Array {
  return typeof data === 'string' ? encoder.encode(data) : data;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.subtle) throw new ConfigurationError('No crypto implementation available (needs node:crypto or WebCrypto crypto.subtle)');
  return c.subtle;
}

/** HMAC-SHA256, synchronous. Node.js only. */
export function hmacSha256Sync(key: string, data: string | Uint8Array): Uint8Array {
  const c = nodeCrypto();
  if (!c) throw new ConfigurationError('Synchronous signing requires Node.js (node:crypto). Use the async variant (WebCrypto) in other runtimes.');
  return new Uint8Array(c.createHmac('sha256', key).update(data).digest());
}

/** HMAC-SHA256 using node:crypto when available, otherwise WebCrypto. */
export async function hmacSha256(key: string, data: string | Uint8Array): Promise<Uint8Array> {
  if (nodeCrypto()) return hmacSha256Sync(key, data);
  const s = subtle();
  const cryptoKey = await s.importKey('raw', utf8(key) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await s.sign('HMAC', cryptoKey, utf8(data) as BufferSource));
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const c = nodeCrypto();
  if (c) return new Uint8Array(c.createHash('sha256').update(data).digest());
  return new Uint8Array(await subtle().digest('SHA-256', data as BufferSource));
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** RFC 4648 §5 base64url without padding (same as Node's `digest('base64url')`). */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64(text: string): string {
  const bytes = utf8(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Constant-time string comparison (length leak only). */
export function timingSafeEqualString(a: string, b: string): boolean {
  const x = utf8(a);
  const y = utf8(b);
  if (x.length !== y.length) return false;
  const c = nodeCrypto();
  if (c) return c.timingSafeEqual(x, y);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] as number) ^ (y[i] as number);
  return diff === 0;
}
