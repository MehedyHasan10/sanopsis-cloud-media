import type { AssetDto, ProjectDto, UploadSessionDto } from '@cloudmedia/shared';
import { api, ApiRequestError } from '@/lib/api/client';
import type { CreateUploadSessionBody, UploadPartResult } from '@/lib/api-contract-extensions';
import { errorMessage } from '@/lib/errors';
import { isActiveUpload, isFinishedUpload, type UploadItem, type UploadOptions } from './upload-types';
import {
  DIRECT_UPLOAD_MAX_BYTES,
  abortedError,
  createSpeedMeter,
  forgetSession,
  isAbortError,
  isSystemFile,
  isTransientError,
  joinUploadFolder,
  newUploadId,
  persistSession,
  precheckFile,
  readPersistedSessions,
  sleep,
} from './upload-utils';

const MAX_PARALLEL_UPLOADS = 3;
const MAX_PARALLEL_PARTS = 3;
const PART_RETRIES = 3;
const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 120_000;
const PROGRESS_PUBLISH_MS = 120;
/** Without an `outcome` field, an asset created this long before the upload started was reused. */
const DUPLICATE_CLOCK_SKEW_MS = 60_000;

// CONTRACT-EXTENSION: POST /upload and POST /upload/sessions/:id/complete — the server adds
// `outcome` ('created' | 'replaced' | 'duplicate') to the returned AssetDto (HTTP 200 = duplicate reused).
type UploadOutcome = 'created' | 'replaced' | 'duplicate';
type UploadResponse = AssetDto & { outcome?: UploadOutcome };

// CONTRACT-EXTENSION: POST /upload/sessions — the server's CreateSessionDto validates `tags` as a
// string array (not a comma list) and also accepts `useFilename` / `uniqueFilename` like POST /upload.
type CreateSessionRequest = Omit<CreateUploadSessionBody, 'tags'> & { tags?: string[]; useFilename?: boolean; uniqueFilename?: boolean };

class SessionGoneError extends Error {
  constructor(message = 'The resumable upload session expired or was aborted on the server.') {
    super(message);
    this.name = 'SessionGoneError';
  }
}

interface Runtime {
  file: File | null;
  options: UploadOptions;
  /** Project snapshot at enqueue time (used for client-side re-validation on retry). */
  project: Pick<ProjectDto, 'allowedFormats' | 'maxFileSizeBytes'> | null;
  /** lastModified of the original file (restored interrupted sessions). */
  expectedLastModified?: number;
  controller: AbortController | null;
  cancelled: boolean;
}

export interface EngineHooks {
  /** New immutable snapshot of the queue. */
  publish(items: UploadItem[]): void;
  /** A successful upload changed server data of this project. */
  invalidate(projectId: string): void;
  /** An upload failed (message from the server, with its request id). */
  failure(name: string, message: string, requestId?: string): void;
  /** The queue became idle after some work. */
  idle(summary: { done: number; failed: number }): void;
  /** Current user id (persisted with resumable sessions). */
  userId(): string | null;
}

export interface EnqueueContext {
  projectId: string;
  project: Pick<ProjectDto, 'allowedFormats' | 'maxFileSizeBytes'>;
}

export interface EnqueueResult {
  added: number;
  resumed: number;
  skipped: number;
  rejected: Array<{ name: string; reason: string }>;
}

export type ResumeResult = { ok: true } | { ok: false; reason: string };

export type UploadEngine = ReturnType<typeof createUploadEngine>;

/**
 * Upload queue state machine, independent of React. The provider wires it to state, toasts and
 * query invalidation. Every item keeps the project it was enqueued for.
 */
export function createUploadEngine(hooks: EngineHooks) {
  let items: UploadItem[] = [];
  const runtime = new Map<string, Runtime>();
  const running = new Set<string>();
  let detached = false;
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  let batch = { done: 0, failed: 0 };

  // --------------------------------------------------------------------------------------------
  // State helpers
  // --------------------------------------------------------------------------------------------

  function publishNow() {
    if (publishTimer) {
      clearTimeout(publishTimer);
      publishTimer = null;
    }
    hooks.publish(items);
  }

  /** Progress-only changes are coalesced to limit re-renders. */
  function publishSoon() {
    if (publishTimer) return;
    publishTimer = setTimeout(() => {
      publishTimer = null;
      hooks.publish(items);
    }, PROGRESS_PUBLISH_MS);
  }

  function get(id: string): UploadItem | undefined {
    return items.find((item) => item.id === id);
  }

  function patch(id: string, changes: Partial<UploadItem>, mode: 'now' | 'soon' = 'now') {
    let found = false;
    items = items.map((item) => {
      if (item.id !== id) return item;
      found = true;
      return { ...item, ...changes };
    });
    if (!found) return;
    if (mode === 'now') publishNow();
    else publishSoon();
  }

  function removeItems(ids: Set<string>) {
    if (ids.size === 0) return;
    items = items.filter((item) => !ids.has(item.id));
    for (const id of ids) runtime.delete(id);
    publishNow();
  }

  function activeCount(): number {
    return items.filter(isActiveUpload).length;
  }

  function checkIdle() {
    if (activeCount() > 0) return;
    if (batch.done + batch.failed === 0) return;
    const summary = batch;
    batch = { done: 0, failed: 0 };
    hooks.idle(summary);
  }

  // --------------------------------------------------------------------------------------------
  // Scheduling
  // --------------------------------------------------------------------------------------------

  function pump() {
    if (detached) return;
    for (const item of items) {
      if (running.size >= MAX_PARALLEL_UPLOADS) break;
      if (item.status === 'queued' && !running.has(item.id)) void run(item.id);
    }
    checkIdle();
  }

  async function run(id: string) {
    const item = get(id);
    const rt = runtime.get(id);
    if (!item || !rt?.file) return;
    const file = rt.file;
    running.add(id);
    const controller = new AbortController();
    rt.controller = controller;
    rt.cancelled = false;
    const startedAt = Date.now();
    patch(id, {
      status: 'uploading',
      startedAt,
      error: undefined,
      requestId: undefined,
      speed: undefined,
      asset: undefined,
      duplicate: undefined,
      ...(item.resumable ? {} : { progress: 0, loaded: 0 }),
    });
    try {
      const response = item.resumable
        ? await runResumable(id, file, rt.options, controller.signal)
        : await runDirect(id, file, rt.options, controller.signal);
      // The transfer slot is free while the server finishes processing.
      running.delete(id);
      pump();
      await settle(id, response, startedAt, controller.signal);
    } catch (err) {
      if (detached || rt.cancelled || isAbortError(err)) return;
      if (err instanceof SessionGoneError) {
        const current = get(id);
        if (current?.sessionId) forgetSession(current.sessionId);
        patch(id, { sessionId: undefined, progress: 0, loaded: 0 });
        fail(id, `${err.message} Retry to upload the file again from the beginning.`);
      } else {
        fail(id, errorMessage(err, 'Upload failed'), err instanceof ApiRequestError ? err.requestId : undefined);
      }
    } finally {
      running.delete(id);
      if (rt.controller === controller) rt.controller = null;
      pump();
    }
  }

  function fail(id: string, message: string, requestId?: string, extra?: Partial<UploadItem>) {
    const item = get(id);
    if (!item) return;
    patch(id, { ...extra, status: 'error', error: message, requestId, speed: undefined });
    batch.failed += 1;
    hooks.failure(item.name, message, requestId);
  }

  // --------------------------------------------------------------------------------------------
  // Transfers
  // --------------------------------------------------------------------------------------------

  function runDirect(id: string, file: File, options: UploadOptions, signal: AbortSignal): Promise<UploadResponse> {
    const item = get(id)!;
    const meter = createSpeedMeter();
    meter.reset(0);
    const form = new FormData();
    form.append('projectId', item.projectId);
    if (item.folder) form.append('folder', item.folder);
    if (options.access) form.append('access', options.access);
    if (options.tags?.length) form.append('tags', options.tags.join(','));
    if (options.uploadPreset) form.append('uploadPreset', options.uploadPreset);
    form.append('useFilename', 'true');
    form.append('uniqueFilename', 'true');
    form.append('wait', 'true');
    form.append('file', file, file.name);
    return api.upload<UploadResponse>('/upload', form, {
      projectId: item.projectId,
      signal,
      onProgress: (loaded, total) => {
        const current = get(id);
        if (!current || current.status !== 'uploading') return;
        const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
        const bytes = Math.round(ratio * file.size);
        if (ratio >= 1) {
          // Bytes are sent; the server is validating, storing and scanning.
          patch(id, { loaded: file.size, progress: 1, status: 'processing', speed: undefined });
        } else {
          patch(id, { loaded: bytes, progress: ratio, speed: meter.sample(bytes) }, 'soon');
        }
      },
    });
  }

  async function loadSession(sessionId: string, signal?: AbortSignal): Promise<UploadSessionDto> {
    try {
      return await api.get<UploadSessionDto>(`/upload/sessions/${sessionId}`, { signal });
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 410)) throw new SessionGoneError();
      throw err;
    }
  }

  function sessionIsUsable(session: UploadSessionDto): boolean {
    return session.status === 'ACTIVE' && Date.parse(session.expiresAt) > Date.now();
  }

  async function uploadPart(sessionId: string, partNumber: number, blob: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await api.upload<UploadPartResult>(`/upload/sessions/${sessionId}/parts/${partNumber}`, blob, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          signal,
          onProgress: (loaded) => onProgress(Math.min(loaded, blob.size)),
        });
        return;
      } catch (err) {
        if (signal.aborted || isAbortError(err)) throw err;
        if (attempt >= PART_RETRIES || !isTransientError(err)) throw err;
        onProgress(0);
        await sleep(1000 * 2 ** attempt, signal);
      }
    }
  }

  async function runResumable(id: string, file: File, options: UploadOptions, signal: AbortSignal): Promise<UploadResponse> {
    const item = get(id)!;
    let session: UploadSessionDto;
    if (item.sessionId) {
      session = await loadSession(item.sessionId, signal);
      if (session.status === 'COMPLETED') {
        // Completed before the page was reloaded; fetch the resulting asset.
        forgetSession(session.id);
        const asset = await api.get<AssetDto>(`/assets/${session.assetId}`, { projectId: item.projectId, signal });
        return { ...asset, outcome: 'created' };
      }
      if (!sessionIsUsable(session)) throw new SessionGoneError();
    } else {
      const body: CreateSessionRequest = {
        projectId: item.projectId,
        filename: file.name,
        size: file.size,
        useFilename: true,
        uniqueFilename: true,
      };
      if (item.folder) body.folder = item.folder;
      if (options.access) body.access = options.access;
      if (options.tags?.length) body.tags = options.tags;
      if (options.uploadPreset) body.uploadPreset = options.uploadPreset;
      session = await api.post<UploadSessionDto>('/upload/sessions', body, { projectId: item.projectId, signal });
      if (signal.aborted) {
        abortServerSession(session.id);
        throw abortedError();
      }
      patch(id, { sessionId: session.id });
      persistSession({
        sessionId: session.id,
        projectId: item.projectId,
        name: file.name,
        size: file.size,
        lastModified: file.lastModified,
        folder: item.folder,
        relativePath: item.relativePath,
        createdAt: Date.now(),
        userId: hooks.userId(),
        options: { access: options.access, tags: options.tags, uploadPreset: options.uploadPreset },
      });
    }

    const sessionId = session.id;
    const { partSize, totalParts } = session;
    const partLength = (n: number) => (n < totalParts ? partSize : file.size - partSize * (totalParts - 1));
    const done = new Set(session.uploadedParts);
    let committed = 0;
    for (const n of done) committed += partLength(n);
    const inflight = new Map<number, number>();
    const meter = createSpeedMeter();
    meter.reset(committed);

    const report = () => {
      const current = get(id);
      if (!current || current.status !== 'uploading') return;
      let loaded = committed;
      for (const bytes of inflight.values()) loaded += bytes;
      loaded = Math.min(loaded, file.size);
      patch(id, { loaded, progress: file.size ? loaded / file.size : 1, speed: meter.sample(loaded) }, 'soon');
    };
    report();

    const missing: number[] = [];
    for (let n = 1; n <= totalParts; n += 1) if (!done.has(n)) missing.push(n);

    // Parts upload in parallel; the first failure aborts the others.
    const inner = new AbortController();
    const onOuterAbort = () => inner.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });
    const failure: { error?: unknown } = {};
    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length && !inner.signal.aborted) {
        const n = missing[cursor]!;
        cursor += 1;
        const start = (n - 1) * partSize;
        const blob = file.slice(start, start + partLength(n));
        await uploadPart(sessionId, n, blob, inner.signal, (loaded) => {
          inflight.set(n, loaded);
          report();
        });
        inflight.delete(n);
        committed += partLength(n);
        report();
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(MAX_PARALLEL_PARTS, missing.length) }, () =>
          worker().catch((err: unknown) => {
            if (failure.error === undefined) failure.error = err;
            inner.abort();
          }),
        ),
      );
    } finally {
      signal.removeEventListener('abort', onOuterAbort);
    }
    if (signal.aborted) throw abortedError();
    if (failure.error !== undefined) {
      const err = failure.error;
      if (err instanceof ApiRequestError && [400, 404, 409, 410].includes(err.status)) {
        // The session may have expired or been aborted meanwhile.
        const latest = await loadSession(sessionId, signal);
        if (!sessionIsUsable(latest)) throw new SessionGoneError();
      }
      throw err;
    }

    patch(id, { status: 'processing', loaded: file.size, progress: 1, speed: undefined });
    const response = await api.post<UploadResponse>(`/upload/sessions/${sessionId}/complete`, undefined, { projectId: item.projectId, signal });
    forgetSession(sessionId);
    return response;
  }

  async function pollAsset(initial: AssetDto, projectId: string, signal: AbortSignal): Promise<AssetDto> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let latest = initial;
    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS, signal);
      try {
        latest = await api.get<AssetDto>(`/assets/${initial.id}`, { projectId, signal });
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (isTransientError(err)) continue;
        // The upload itself succeeded; stop watching and report what we know.
        return latest;
      }
      if (latest.status !== 'SCANNING' && latest.status !== 'UPLOADING') return latest;
    }
    return latest;
  }

  async function settle(id: string, response: UploadResponse, startedAt: number, signal: AbortSignal) {
    const item = get(id);
    if (!item) return;
    const { outcome, ...rest } = response;
    let asset: AssetDto = rest;
    const duplicate = outcome ? outcome === 'duplicate' : Date.parse(asset.createdAt) < startedAt - DUPLICATE_CLOCK_SKEW_MS;
    hooks.invalidate(item.projectId);
    if (asset.status === 'SCANNING' || asset.status === 'UPLOADING') {
      patch(id, { status: 'processing', asset, duplicate, progress: 1, loaded: item.size, speed: undefined });
      asset = await pollAsset(asset, item.projectId, signal);
      hooks.invalidate(item.projectId);
    }
    if (asset.status === 'QUARANTINED') {
      fail(id, 'The malware scanner quarantined this file; it will not be delivered.', undefined, { asset, duplicate });
      return;
    }
    if (asset.status === 'FAILED') {
      fail(id, 'The file was stored but could not be processed.', undefined, { asset, duplicate });
      return;
    }
    patch(id, { status: 'done', asset, duplicate, progress: 1, loaded: item.size, speed: undefined });
    batch.done += 1;
  }

  // --------------------------------------------------------------------------------------------
  // Public API
  // --------------------------------------------------------------------------------------------

  function abortServerSession(sessionId: string) {
    forgetSession(sessionId);
    api.delete(`/upload/sessions/${sessionId}`).catch(() => undefined);
  }

  function matchesInterrupted(item: UploadItem, file: File, projectId: string): boolean {
    if (item.status !== 'interrupted' || item.projectId !== projectId) return false;
    if (item.name !== file.name || item.size !== file.size) return false;
    const expected = runtime.get(item.id)?.expectedLastModified;
    return expected === undefined || expected === file.lastModified;
  }

  function enqueue(entries: Array<{ file: File; relativePath: string }>, options: UploadOptions, ctx: EnqueueContext): EnqueueResult {
    const result: EnqueueResult = { added: 0, resumed: 0, skipped: 0, rejected: [] };
    const added: UploadItem[] = [];
    const resumeIds: Array<[string, File]> = [];
    const baseOptions: UploadOptions = { access: options.access, tags: options.tags, uploadPreset: options.uploadPreset };
    for (const { file, relativePath } of entries) {
      if (relativePath && isSystemFile(relativePath)) {
        result.skipped += 1;
        continue;
      }
      const interrupted = items.find((item) => matchesInterrupted(item, file, ctx.projectId) && !resumeIds.some(([rid]) => rid === item.id));
      if (interrupted) {
        resumeIds.push([interrupted.id, file]);
        continue;
      }
      const folder = joinUploadFolder(options.folder, relativePath);
      const id = newUploadId();
      const reason = precheckFile(file, ctx.project);
      runtime.set(id, { file, options: baseOptions, project: ctx.project, controller: null, cancelled: false });
      added.push({
        id,
        name: file.name,
        size: file.size,
        relativePath,
        folder: folder || null,
        projectId: ctx.projectId,
        status: reason ? 'error' : 'queued',
        progress: 0,
        loaded: 0,
        error: reason ?? undefined,
        resumable: file.size > DIRECT_UPLOAD_MAX_BYTES,
      });
      if (reason) result.rejected.push({ name: relativePath || file.name, reason });
      else result.added += 1;
    }
    if (added.length) {
      items = [...items, ...added];
      publishNow();
    }
    for (const [id, file] of resumeIds) {
      if (resumeWithFile(id, file).ok) result.resumed += 1;
    }
    pump();
    return result;
  }

  function cancel(id: string) {
    const item = get(id);
    if (!item) return;
    if (item.status === 'interrupted') {
      void discardInterrupted(id);
      return;
    }
    if (!isActiveUpload(item)) return;
    // Once the server returned the asset only the processing watch is left; nothing to cancel.
    if (item.status === 'processing' && item.asset) return;
    const rt = runtime.get(id);
    if (rt) {
      rt.cancelled = true;
      rt.controller?.abort();
    }
    const changes: Partial<UploadItem> = { status: 'cancelled', speed: undefined };
    if (item.resumable && item.sessionId) {
      abortServerSession(item.sessionId);
      Object.assign(changes, { sessionId: undefined, progress: 0, loaded: 0 });
    }
    patch(id, changes);
    pump();
  }

  /** Re-enqueues a failed/cancelled upload. Returns 'needs-file' when the File is no longer available (after a reload). */
  function retry(id: string): 'ok' | 'needs-file' | 'invalid' | 'ignored' {
    const item = get(id);
    const rt = runtime.get(id);
    if (!item || (item.status !== 'error' && item.status !== 'cancelled')) return 'ignored';
    if (!rt?.file) return 'needs-file';
    const reason = precheckFile(rt.file, rt.project);
    if (reason) {
      patch(id, { error: reason, requestId: undefined });
      hooks.failure(item.name, reason);
      return 'invalid';
    }
    rt.cancelled = false;
    patch(id, {
      status: 'queued',
      error: undefined,
      requestId: undefined,
      asset: undefined,
      duplicate: undefined,
      speed: undefined,
      ...(item.resumable && item.sessionId ? {} : { progress: 0, loaded: 0 }),
    });
    pump();
    return 'ok';
  }

  function resumeWithFile(id: string, file: File): ResumeResult {
    const item = get(id);
    if (!item) return { ok: false, reason: 'This upload is no longer in the queue.' };
    if (item.status !== 'interrupted' && item.status !== 'error' && item.status !== 'cancelled') {
      return { ok: false, reason: 'This upload is already running.' };
    }
    const rt = runtime.get(id) ?? { file: null, options: {}, project: null, controller: null, cancelled: false };
    const expected = rt.expectedLastModified;
    if (file.name !== item.name || file.size !== item.size || (expected !== undefined && expected !== file.lastModified)) {
      return { ok: false, reason: `Select the original file “${item.name}” (${item.size.toLocaleString('en-US')} bytes) to resume.` };
    }
    rt.file = file;
    rt.cancelled = false;
    runtime.set(id, rt);
    patch(id, { status: 'queued', error: undefined, requestId: undefined, speed: undefined });
    pump();
    return { ok: true };
  }

  /** Aborts the server session of an interrupted upload and forgets it. Throws when the server refuses. */
  async function discardInterrupted(id: string): Promise<void> {
    const item = get(id);
    if (!item) return;
    if (item.sessionId) {
      try {
        await api.delete(`/upload/sessions/${item.sessionId}`);
      } catch (err) {
        const gone = err instanceof ApiRequestError && [400, 404, 409, 410].includes(err.status);
        if (!gone) throw err;
      }
      forgetSession(item.sessionId);
    }
    removeItems(new Set([id]));
  }

  function remove(id: string) {
    const item = get(id);
    if (!item) return;
    if (item.status === 'interrupted') {
      void discardInterrupted(id).catch(() => undefined);
      return;
    }
    if (isActiveUpload(item) && !(item.status === 'processing' && item.asset)) cancel(id);
    else if (item.status === 'error' && item.sessionId) abortServerSession(item.sessionId);
    const rt = runtime.get(id);
    rt?.controller?.abort();
    removeItems(new Set([id]));
    pump();
  }

  function clearFinished() {
    const ids = new Set<string>();
    for (const item of items) {
      if (!isFinishedUpload(item)) continue;
      if (item.status === 'error' && item.sessionId) abortServerSession(item.sessionId);
      ids.add(item.id);
    }
    removeItems(ids);
  }

  /** Shows resumable sessions persisted by a previous page load as interrupted items. */
  function restore(userId: string | null): number {
    const known = new Set(items.map((item) => item.sessionId).filter(Boolean));
    const restored: UploadItem[] = [];
    for (const s of readPersistedSessions()) {
      if (known.has(s.sessionId)) continue;
      if (s.userId && userId && s.userId !== userId) continue;
      const id = newUploadId();
      runtime.set(id, {
        file: null,
        options: s.options ?? {},
        project: null,
        expectedLastModified: s.lastModified,
        controller: null,
        cancelled: false,
      });
      restored.push({
        id,
        name: s.name,
        size: s.size,
        relativePath: s.relativePath,
        folder: s.folder,
        projectId: s.projectId,
        status: 'interrupted',
        progress: 0,
        loaded: 0,
        resumable: true,
        sessionId: s.sessionId,
      });
    }
    if (restored.length === 0) return 0;
    items = [...items, ...restored];
    publishNow();
    for (const item of restored) void refreshInterrupted(item.id);
    return restored.length;
  }

  /** Loads the server state of a restored session (progress, or expiry). */
  async function refreshInterrupted(id: string) {
    const item = get(id);
    if (!item?.sessionId) return;
    const sessionId = item.sessionId;
    let session: UploadSessionDto | null = null;
    let gone = false;
    try {
      session = await api.get<UploadSessionDto>(`/upload/sessions/${sessionId}`);
      gone = session.status !== 'COMPLETED' && !sessionIsUsable(session);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 410 || err.status === 403)) gone = true;
      else return; // offline or server error: keep the item resumable
    }
    const current = get(id);
    if (!current || current.status !== 'interrupted') return;
    if (gone || !session) {
      forgetSession(sessionId);
      patch(id, {
        status: 'error',
        sessionId: undefined,
        error: 'This interrupted upload expired on the server. Retry and select the file again to upload it from the beginning.',
      });
      return;
    }
    const s = session;
    if (s.status === 'COMPLETED') {
      forgetSession(sessionId);
      try {
        const asset = await api.get<AssetDto>(`/assets/${s.assetId}`, { projectId: current.projectId });
        patch(id, { status: 'done', asset, progress: 1, loaded: current.size, sessionId: undefined });
      } catch {
        removeItems(new Set([id]));
      }
      return;
    }
    const partLength = (n: number) => (n < s.totalParts ? s.partSize : s.size - s.partSize * (s.totalParts - 1));
    const loaded = Math.min(current.size, s.uploadedParts.reduce((sum, n) => sum + partLength(n), 0));
    patch(id, { loaded, progress: current.size ? loaded / current.size : 0 });
  }

  return {
    getItems: () => items,
    activeCount,
    enqueue,
    cancel,
    retry,
    resumeWithFile,
    discardInterrupted,
    remove,
    clearFinished,
    restore,
    /** (Re)activates the engine (provider mount). */
    attach() {
      detached = false;
    },
    /** Provider unmount: stops transfers without touching server sessions (they stay resumable). */
    detach() {
      detached = true;
      if (publishTimer) clearTimeout(publishTimer);
      publishTimer = null;
      for (const rt of runtime.values()) rt.controller?.abort();
      running.clear();
    },
  };
}
