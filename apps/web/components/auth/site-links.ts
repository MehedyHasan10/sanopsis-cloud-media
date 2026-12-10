import type { RuntimeConfig } from '@/lib/config';

const AUTH_ROUTES = ['/login', '/register'];

/**
 * Validates a `?next=` redirect target. Only same-origin relative paths are allowed: the value must
 * start with a single "/" (not "//" or "/\", which browsers treat as protocol-relative URLs) and
 * must not contain control characters or backslashes. Sign-in pages are rejected to avoid loops.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  const path = value.split(/[?#]/)[0] ?? '';
  if (AUTH_ROUTES.some((route) => path === route || path.startsWith(`${route}/`))) return null;
  return value;
}

/** Appends `?next=` (and other params) to an auth route, skipping empty values. */
export function authHref(path: string, params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export type SiteSection = 'docs' | 'status' | 'dashboard';

/**
 * Absolute link to another public section of the deployment. Docs and status can be served on
 * their own hosts (DOCS_HOST / STATUS_HOST, rewritten by proxy.ts), where a relative "/status"
 * would resolve inside the docs section, so cross-section links are always built from WEB_URL or
 * the configured host. Falls back to a relative path when WEB_URL is not configured.
 */
export function siteUrl(config: RuntimeConfig, section: SiteSection, path = ''): string {
  const web = config.webUrl.replace(/\/+$/, '');
  let protocol = 'https:';
  try {
    if (web) protocol = new URL(web).protocol;
  } catch {
    /* keep https */
  }
  if (section === 'dashboard') return `${web}${path || '/overview'}`;
  const host = section === 'docs' ? config.docsHost : config.statusHost;
  if (host) return `${protocol}//${host}${path}`;
  return `${web}/${section}${path}`;
}
