import { NextResponse, type NextRequest } from 'next/server';
import { ensureEnv } from '@/lib/runtime-config';

/**
 * Runs before every page request (Next 16 "proxy", formerly middleware; Node.js runtime).
 *
 * 1. Host-based routing: ADMIN_HOST → /admin…, DOCS_HOST → /docs…, STATUS_HOST → /status…
 *    (read from the runtime environment; skipped when unset).
 * 2. Content-Security-Policy with a per-request script nonce and the deployment's API / media
 *    origins (runtime env, so one image works for every domain). Next applies the nonce to its
 *    own scripts by reading the CSP request header.
 */

const AUTH_PATHS = ['/login', '/register', '/verify-email', '/forgot-password', '/reset-password', '/confirm-email', '/invite'];

function normalizeHost(value: string | undefined): string | null {
  const v = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '');
  return v || null;
}

function origin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function startsWithSegment(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function hostRewrite(request: NextRequest): string | null {
  const raw = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '').split(',')[0]!.trim().toLowerCase();
  if (!raw) return null;
  const hostname = raw.replace(/:\d+$/, '');
  const matches = (configured: string | null) => !!configured && (configured === raw || configured === hostname);
  const path = request.nextUrl.pathname;
  const suffix = path === '/' ? '' : path;

  if (matches(normalizeHost(process.env.ADMIN_HOST))) {
    if (startsWithSegment(path, '/admin') || AUTH_PATHS.some((p) => startsWithSegment(path, p))) return null;
    return `/admin${suffix}`;
  }
  if (matches(normalizeHost(process.env.DOCS_HOST))) {
    return startsWithSegment(path, '/docs') ? null : `/docs${suffix}`;
  }
  if (matches(normalizeHost(process.env.STATUS_HOST))) {
    return startsWithSegment(path, '/status') ? null : `/status${suffix}`;
  }
  return null;
}

function contentSecurityPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== 'production';
  const api = origin(process.env.API_URL);
  const media = origin(process.env.MEDIA_URL);
  const remote = [api, media].filter((o): o is string => !!o);
  const uniq = (list: string[]) => [...new Set(list)].join(' ');
  const secure = (process.env.WEB_URL ?? '').startsWith('https://');
  const directives = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // Radix / Recharts set inline style attributes; nonces do not apply to style attributes.
    `style-src 'self' 'unsafe-inline'`,
    // Media previews may come from project custom domains (https) besides the media origin.
    `img-src ${uniq(["'self'", 'data:', 'blob:', 'https:', ...remote])}`,
    `media-src ${uniq(["'self'", 'blob:', 'https:', ...remote])}`,
    `connect-src ${uniq(["'self'", ...remote, ...(dev ? ['ws:', 'wss:'] : [])])}`,
    `frame-src ${uniq(["'self'", 'blob:', ...remote])}`,
    `worker-src 'self' blob:`,
    `font-src 'self' data:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `manifest-src 'self'`,
  ];
  if (secure) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

export function proxy(request: NextRequest) {
  ensureEnv();
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);

  const rewritePath = hostRewrite(request);
  const response = rewritePath
    ? NextResponse.rewrite(new URL(`${rewritePath}${request.nextUrl.search}`, request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    // Everything except Next static assets and public files with an extension.
    '/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|robots\\.txt|.*\\.(?:png|jpg|jpeg|gif|webp|avif|svg|ico|txt|xml|json|woff2?)$).*)',
  ],
};
