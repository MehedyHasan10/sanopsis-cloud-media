'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AssetDto, FolderDto, Paginated } from '@cloudmedia/shared';
import type { BulkAction, BulkActionResult, DuplicateGroup, SignedUrlResult } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { copyToClipboard, pluralize, saveBlob } from '@/lib/utils';

// -------------------------------------------------------------------------------------------------
// Queries
// -------------------------------------------------------------------------------------------------

export function fetchAssets(
  projectId: string,
  query: Record<string, string | number | boolean | undefined>,
  rootOnly: boolean,
  signal?: AbortSignal,
): Promise<Paginated<AssetDto>> {
  // `folder=` (empty path) lists only root-level assets; the client drops empty query values,
  // so it is appended to the path directly.
  return api.get<Paginated<AssetDto>>(rootOnly ? '/assets?folder=' : '/assets', { query: { projectId, ...query }, signal });
}

export function fetchFolders(projectId: string, signal?: AbortSignal): Promise<FolderDto[]> {
  return api.get<FolderDto[]>('/folders', { query: { projectId }, signal });
}

export function isBusyStatus(asset: Pick<AssetDto, 'status'>): boolean {
  return asset.status === 'UPLOADING' || asset.status === 'SCANNING';
}

/** Size, copy count and reclaimable bytes of a duplicate group (derived from its assets when absent). */
export function duplicateStats(group: DuplicateGroup): { size: number; count: number; wastedBytes: number } {
  const size = Number.isFinite(group.size) ? group.size : (group.assets[0]?.size ?? 0);
  const count = Number.isFinite(group.count) ? group.count : group.assets.length;
  const wastedBytes = Number.isFinite(group.wastedBytes) ? group.wastedBytes : size * Math.max(0, count - 1);
  return { size, count, wastedBytes };
}

// -------------------------------------------------------------------------------------------------
// Cache helpers
// -------------------------------------------------------------------------------------------------

function isAssetPage(value: unknown): value is Paginated<AssetDto> {
  return !!value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items);
}

function isDuplicateGroups(value: unknown): value is DuplicateGroup[] {
  return Array.isArray(value) && value.every((g) => !!g && typeof g === 'object' && Array.isArray((g as { assets?: unknown }).assets));
}

/** Applies `update` to every cached copy of the given assets (lists, duplicate groups, details). */
export function patchCachedAssets(qc: QueryClient, projectId: string, ids: ReadonlySet<string>, update: (asset: AssetDto) => AssetDto): void {
  qc.setQueriesData<unknown>({ queryKey: qk.assets.all(projectId) }, (old: unknown) => {
    if (isAssetPage(old)) {
      if (!old.items.some((a) => ids.has(a.id))) return old;
      return { ...old, items: old.items.map((a) => (ids.has(a.id) ? update(a) : a)) };
    }
    if (isDuplicateGroups(old) && old.length > 0) {
      return old.map((g) => (g.assets.some((a) => ids.has(a.id)) ? { ...g, assets: g.assets.map((a) => (ids.has(a.id) ? update(a) : a)) } : g));
    }
    return old;
  });
  for (const id of ids) {
    qc.setQueryData<AssetDto>(qk.assets.detail(id), (old) => (old ? update(old) : old));
  }
}

/** Refreshes every asset list of the project (and folders / details when relevant). */
export function invalidateAssets(qc: QueryClient, projectId: string, options: { folders?: boolean; ids?: Iterable<string> } = {}): void {
  void qc.invalidateQueries({ queryKey: qk.assets.all(projectId) });
  if (options.folders) void qc.invalidateQueries({ queryKey: qk.folders.all(projectId) });
  if (options.ids) for (const id of options.ids) void qc.invalidateQueries({ queryKey: qk.assets.detail(id) });
}

// -------------------------------------------------------------------------------------------------
// Mutations
// -------------------------------------------------------------------------------------------------

/** Optimistic favorite toggle (POST / DELETE /assets/:id/favorite). */
export function useFavoriteMutation(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      favorite ? api.post<AssetDto>(`/assets/${id}/favorite`) : api.delete<AssetDto>(`/assets/${id}/favorite`),
    onMutate: async ({ id, favorite }) => {
      await qc.cancelQueries({ queryKey: qk.assets.all(projectId) });
      const snapshot = qc.getQueriesData<unknown>({ queryKey: qk.assets.all(projectId) });
      const detail = qc.getQueryData<AssetDto>(qk.assets.detail(id));
      patchCachedAssets(qc, projectId, new Set([id]), (a) => ({ ...a, favorite }));
      return { snapshot, detail };
    },
    onError: (err, { id }, ctx) => {
      if (ctx) {
        for (const [key, data] of ctx.snapshot) qc.setQueryData(key, data);
        if (ctx.detail) qc.setQueryData(qk.assets.detail(id), ctx.detail);
      }
      toastError(err);
    },
    onSettled: (_data, _err, { id }) => invalidateAssets(qc, projectId, { ids: [id] }),
  });
}

export interface BulkBody {
  action: BulkAction;
  ids: string[];
  folderId?: string | null;
  tags?: string[];
}

const BULK_DONE: Record<BulkAction, string> = {
  delete: 'moved to the recycle bin',
  restore: 'restored',
  purge: 'permanently deleted',
  move: 'moved',
  copy: 'copied',
  publish: 'published',
  unpublish: 'unpublished',
  tag: 'tagged',
  untag: 'untagged',
  favorite: 'added to favorites',
  unfavorite: 'removed from favorites',
};

const FOLDER_AFFECTING: ReadonlySet<BulkAction> = new Set<BulkAction>(['delete', 'restore', 'purge', 'move', 'copy']);

/** "x succeeded, y failed" toast with the failure reasons (server sends `error`; older builds `message`). */
export function reportBulkResult(result: BulkActionResult, action: BulkAction, nameOf: (id: string) => string | undefined): void {
  const ok = result.succeeded?.length ?? 0;
  const failed = result.failed ?? [];
  const done = BULK_DONE[action];
  if (failed.length === 0) {
    toast.success(`${pluralize(ok, 'asset')} ${done}`);
    return;
  }
  const reasons = (
    <ul className="mt-1 space-y-0.5">
      {failed.slice(0, 4).map((f) => {
        const reason = f.error ?? (f as { message?: string }).message ?? 'Failed';
        return (
          <li key={f.id} className="break-words">
            <span className="font-medium">{nameOf(f.id) ?? f.id}</span>: {reason}
          </li>
        );
      })}
      {failed.length > 4 ? <li>+{failed.length - 4} more</li> : null}
    </ul>
  );
  if (ok === 0) toast.error(`No assets ${done} — ${pluralize(failed.length, 'failure')}`, { description: reasons });
  else toast.warning(`${ok} succeeded, ${failed.length} failed`, { description: reasons });
}

/**
 * POST /assets/bulk → BulkActionResult. Reports the per-asset outcome and refreshes lists. Request
 * errors are NOT toasted here — callers decide (dialogs that toast thrown errors themselves vs buttons).
 */
export function useBulkAction(projectId: string, nameOf: (id: string) => string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkBody) => api.post<BulkActionResult>('/assets/bulk', body, { projectId }),
    onSuccess: (result, body) => reportBulkResult(result, body.action, nameOf),
    onSettled: (_r, _e, body) => invalidateAssets(qc, projectId, { folders: FOLDER_AFFECTING.has(body.action), ids: body.ids }),
  });
}

// -------------------------------------------------------------------------------------------------
// Copy / download helpers
// -------------------------------------------------------------------------------------------------

/** Copies the public URL, or a 1-hour signed URL for signed/private assets. */
export async function copyAssetUrl(asset: AssetDto): Promise<void> {
  try {
    if (asset.url) {
      const ok = await copyToClipboard(asset.url);
      if (ok) toast.success('URL copied');
      else toast.error('Copy failed — your browser blocked clipboard access');
      return;
    }
    const signed = await api.post<SignedUrlResult>(`/assets/${asset.id}/signed-url`, { expiresIn: 3600 });
    const ok = await copyToClipboard(signed.url);
    if (ok) toast.success('Signed URL copied', { description: 'It expires in 1 hour.' });
    else toast.error('Copy failed — your browser blocked clipboard access');
  } catch (err) {
    toastError(err);
  }
}

export async function downloadAsset(asset: AssetDto): Promise<void> {
  const id = toast.loading(`Downloading ${asset.filename}…`);
  try {
    const { blob, filename } = await api.blob(`/assets/${asset.id}/download`);
    saveBlob(blob, filename ?? asset.filename);
    toast.success('Download started', { id });
  } catch (err) {
    toast.dismiss(id);
    toastError(err);
  }
}

export async function downloadZip(ids: string[]): Promise<void> {
  const id = toast.loading(`Preparing ZIP of ${pluralize(ids.length, 'asset')}…`, { description: 'Large selections can take a while.' });
  try {
    const { blob, filename } = await api.blob('/assets/bulk/download', { method: 'POST', body: { ids } });
    saveBlob(blob, filename ?? 'assets.zip');
    toast.success('ZIP ready — download started', { id, description: undefined });
  } catch (err) {
    toast.dismiss(id);
    toastError(err);
  }
}
