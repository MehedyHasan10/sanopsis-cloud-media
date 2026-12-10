import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

/** Normalises IPv4-mapped IPv6 addresses ("::ffff:1.2.3.4" → "1.2.3.4"). */
export function normalizeIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  try {
    const parsed = ipaddr.parse(ip);
    if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
      return (parsed as ipaddr.IPv6).toIPv4Address().toString();
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/** Validates an IP or CIDR entry for API key allowlists. Returns the normalised form or null. */
export function normalizeCidr(entry: string): string | null {
  const value = entry.trim();
  try {
    if (value.includes('/')) {
      const [addr, bits] = ipaddr.parseCIDR(value);
      return `${addr.toString()}/${bits}`;
    }
    return ipaddr.parse(value).toString();
  } catch {
    return null;
  }
}

export function ipMatchesAny(ip: string | undefined, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true;
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  const addr = ipaddr.parse(normalized);
  return allowlist.some((entry) => {
    try {
      if (entry.includes('/')) {
        const range = ipaddr.parseCIDR(entry);
        return addr.kind() === range[0].kind() && addr.match(range);
      }
      return ipaddr.parse(entry).toString() === addr.toString();
    } catch {
      return false;
    }
  });
}

/** True for loopback, private, link-local, multicast, reserved and other non-public ranges. */
export function isPrivateAddress(ip: string): boolean {
  try {
    let addr = ipaddr.parse(ip);
    if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) addr = (addr as ipaddr.IPv6).toIPv4Address();
    return addr.range() !== 'unicast';
  } catch {
    return true;
  }
}

/**
 * SSRF guard for outbound requests to user-supplied URLs (webhooks). Requires http(s), rejects
 * credentials in the URL, and resolves the host to ensure every address is public.
 * Returns the resolved address the caller must connect to (prevents DNS rebinding).
 */
export async function assertPublicHttpUrl(raw: string, allowPrivate = false): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https URLs are allowed');
  if (url.username || url.password) throw new Error('URLs must not contain credentials');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = ipaddr.isValid(host) ? [{ address: host, family: host.includes(':') ? 6 : 4 }] : await lookup(host, { all: true, verbatim: true });
  if (addresses.length === 0) throw new Error('Host does not resolve');
  if (!allowPrivate) {
    for (const a of addresses) {
      if (isPrivateAddress(a.address)) throw new Error('URL resolves to a private or reserved address');
    }
  }
  const first = addresses[0]!;
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}
