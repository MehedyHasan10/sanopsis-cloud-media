// Server-side only (reads process.env); imported by app/layout.tsx and proxy.ts.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeConfig } from '@/lib/config';

let envLoaded = false;

/**
 * Containers and systemd provide API_URL & co. directly. For local `next start` / standalone
 * runs the values live in the monorepo root `.env`, which the server process does not read on
 * its own, so read it once and fill in only the variables that are not already set.
 * (`@next/env` cannot be reused here: it caches the first directory it was asked to load.)
 */
export function ensureEnv(): void {
  if (envLoaded || process.env.API_URL) return;
  envLoaded = true;
  const file = [process.cwd(), path.resolve(process.cwd(), '..', '..')].map((dir) => path.join(dir, '.env')).find((f) => existsSync(f));
  if (!file) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    const [, key, raw] = match;
    if (process.env[key!] !== undefined) continue;
    process.env[key!] = raw!.replace(/^(['"])(.*)\1$/, '$2');
  }
}

function url(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '');
}

/** Normalises a host setting ("admin.example.com", "https://admin.example.com/") to "admin.example.com". */
export function normalizeHost(value: string | undefined): string | null {
  const v = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '');
  return v || null;
}

/**
 * Reads deployment configuration from the process environment at request time. Called from the
 * root layout (a dynamic server component), so the same build serves any domain.
 */
export function readRuntimeConfig(): RuntimeConfig {
  ensureEnv();
  return {
    apiUrl: url(process.env.API_URL),
    mediaUrl: url(process.env.MEDIA_URL),
    webUrl: url(process.env.WEB_URL),
    appName: (process.env.APP_NAME ?? '').trim() || 'CloudMedia',
    adminHost: normalizeHost(process.env.ADMIN_HOST),
    docsHost: normalizeHost(process.env.DOCS_HOST),
    statusHost: normalizeHost(process.env.STATUS_HOST),
  };
}
