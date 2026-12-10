import { FORMATS, SUPPORTED_EXTENSIONS, extensionOf, formatBytes, formatForExtension, type AssetAccess, type ProjectDto } from '@cloudmedia/shared';
import { ApiRequestError } from '@/lib/api/client';
import { storageGetJson, storageSetJson } from '@/lib/utils';

/** Files up to this size use a single `POST /upload`; larger files use resumable multipart sessions. */
export const DIRECT_UPLOAD_MAX_BYTES = 32 * 1024 * 1024;

/** localStorage key holding in-flight resumable sessions (resume after reload). */
export const UPLOAD_SESSIONS_STORAGE_KEY = 'cloudmedia.uploadSessions';

/** Persisted sessions older than this are dropped without asking the server (sessions expire after 24 h). */
const SESSION_MAX_AGE_MS = 7 * 24 * 3600_000;

/** Normalises a folder path: backslashes → '/', trims segments, removes empty segments. */
export function normalizeFolderPath(path: string | null | undefined): string {
  if (!path) return '';
  return path
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('/');
}

/** Directory part of a relative path ("photos/2024/a.jpg" → "photos/2024"). */
export function relativeDirname(relativePath: string): string {
  const parts = normalizeFolderPath(relativePath).split('/');
  parts.pop();
  return parts.join('/');
}

/** Target folder of a file: base folder joined with the directory of its relative path. */
export function joinUploadFolder(base: string | null | undefined, relativePath: string): string {
  return normalizeFolderPath([normalizeFolderPath(base), relativeDirname(relativePath)].filter(Boolean).join('/'));
}

const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini', 'ehthumbs.db']);

/**
 * Hidden/system files picked up when a whole directory is uploaded (.DS_Store, Thumbs.db, files
 * inside .git/…). They are skipped silently for directory uploads.
 */
export function isSystemFile(relativePath: string): boolean {
  const segments = normalizeFolderPath(relativePath).split('/');
  const name = (segments[segments.length - 1] ?? '').toLowerCase();
  return SYSTEM_FILES.has(name) || segments.some((segment) => segment.startsWith('.'));
}

/** Canonical formats allowed by the project (`allowedFormats` may list formats or extensions); null = all. */
export function allowedFormatSet(project: Pick<ProjectDto, 'allowedFormats'> | null | undefined): Set<string> | null {
  const list = project?.allowedFormats ?? [];
  if (list.length === 0) return null;
  const wanted = new Set(list.map((f) => f.toLowerCase().replace(/^\./, '')));
  const allowed = new Set<string>();
  for (const info of FORMATS) {
    if (wanted.has(info.format) || info.extensions.some((ext) => wanted.has(ext))) allowed.add(info.format);
  }
  return allowed;
}

/** `accept` attribute for file pickers. */
export function acceptAttribute(project: Pick<ProjectDto, 'allowedFormats'> | null | undefined): string {
  const allowed = allowedFormatSet(project);
  const extensions = allowed ? FORMATS.filter((f) => allowed.has(f.format)).flatMap((f) => f.extensions) : SUPPORTED_EXTENSIONS;
  return extensions.map((ext) => `.${ext}`).join(',');
}

/** Client-side validation before uploading (the server validates again, by content). Returns the reason or null. */
export function precheckFile(file: File, project: Pick<ProjectDto, 'allowedFormats' | 'maxFileSizeBytes'> | null | undefined): string | null {
  if (file.size === 0) return 'The file is empty.';
  const max = project?.maxFileSizeBytes ?? 0;
  if (max > 0 && file.size > max) return `The file is ${formatBytes(file.size)}; this project accepts files up to ${formatBytes(max)}.`;
  const ext = extensionOf(file.name);
  const info = ext ? formatForExtension(ext) : undefined;
  if (!info) return ext ? `“.${ext}” files are not supported.` : 'Files without an extension are not supported.';
  const allowed = allowedFormatSet(project);
  if (allowed && !allowed.has(info.format)) return `${info.format.toUpperCase()} files are not allowed in this project.`;
  return null;
}

// -------------------------------------------------------------------------------------------------
// Errors
// -------------------------------------------------------------------------------------------------

export function abortedError(): ApiRequestError {
  return new ApiRequestError({ status: 0, error: 'Aborted', message: 'Upload cancelled' });
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof ApiRequestError) return err.error === 'Aborted';
  return err instanceof DOMException && err.name === 'AbortError';
}

/** Network failures, rate limiting and server errors are worth retrying. */
export function isTransientError(err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return false;
  if (err.error === 'Aborted') return false;
  return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

let idCounter = 0;

/** Unique id (crypto.randomUUID is unavailable on plain-http origins). */
export function newUploadId(): string {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  idCounter += 1;
  return `upl-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// -------------------------------------------------------------------------------------------------
// Persisted resumable sessions
// -------------------------------------------------------------------------------------------------

export interface PersistedUploadSession {
  sessionId: string;
  projectId: string;
  name: string;
  size: number;
  lastModified?: number;
  folder: string | null;
  relativePath: string;
  createdAt: number;
  /** User that created the session (sessions are private to their creator). */
  userId?: string | null;
  /** Options used at creation, re-applied when the upload has to restart from scratch. */
  options?: { access?: AssetAccess; tags?: string[]; uploadPreset?: string };
}

function isPersistedSession(value: unknown): value is PersistedUploadSession {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sessionId === 'string' &&
    typeof v.projectId === 'string' &&
    typeof v.name === 'string' &&
    typeof v.size === 'number' &&
    typeof v.createdAt === 'number' &&
    (v.folder === null || typeof v.folder === 'string') &&
    typeof v.relativePath === 'string'
  );
}

export function readPersistedSessions(): PersistedUploadSession[] {
  const raw = storageGetJson<unknown>(UPLOAD_SESSIONS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  const now = Date.now();
  return raw.filter(isPersistedSession).filter((s) => now - s.createdAt < SESSION_MAX_AGE_MS);
}

function writePersistedSessions(list: PersistedUploadSession[]): void {
  storageSetJson(UPLOAD_SESSIONS_STORAGE_KEY, list.length ? list : undefined);
}

export function persistSession(entry: PersistedUploadSession): void {
  writePersistedSessions([...readPersistedSessions().filter((s) => s.sessionId !== entry.sessionId), entry]);
}

export function forgetSession(sessionId: string): void {
  const all = readPersistedSessions();
  const next = all.filter((s) => s.sessionId !== sessionId);
  if (next.length !== all.length) writePersistedSessions(next);
}

/** Exponentially smoothed transfer speed (bytes/s). */
export function createSpeedMeter() {
  let lastTime = 0;
  let lastBytes = 0;
  let speed: number | undefined;
  return {
    reset(bytes: number) {
      lastTime = Date.now();
      lastBytes = bytes;
      speed = undefined;
    },
    sample(bytes: number): number | undefined {
      const now = Date.now();
      if (!lastTime) {
        lastTime = now;
        lastBytes = bytes;
        return speed;
      }
      const elapsed = now - lastTime;
      if (elapsed < 500) return speed;
      const instant = Math.max(0, ((bytes - lastBytes) * 1000) / elapsed);
      speed = speed === undefined ? instant : speed * 0.7 + instant * 0.3;
      lastTime = now;
      lastBytes = bytes;
      return speed;
    },
  };
}
