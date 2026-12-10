'use client';

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AssetDto, Permission, ProjectDto } from '@cloudmedia/shared';
import { api } from '@/lib/api/client';
import type { DerivativeDto, SignedUrlResult } from '@/lib/api-contract-extensions';
import { useConfig } from '@/lib/config';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { saveBlob } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { deliveryBaseFor, isDeliverable, isProcessing, type DeliveryBase } from './asset-utils';

/**
 * GET /assets/:id — polls every 3 s while the file is uploading or being scanned, and refreshes the
 * asset lists once processing finishes (status badges, thumbnails).
 */
export function useAssetQuery(assetId: string | null) {
  const queryClient = useQueryClient();
  const queryKey = qk.assets.detail(assetId ?? '');
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<AssetDto>(queryKey);
      const asset = await api.get<AssetDto>(`/assets/${encodeURIComponent(assetId!)}`, { signal });
      if (previous && isProcessing(previous) && !isProcessing(asset)) {
        void queryClient.invalidateQueries({ queryKey: qk.assets.all(asset.projectId) });
      }
      return asset;
    },
    enabled: !!assetId,
    refetchInterval: (query) => (query.state.data && isProcessing(query.state.data) ? 3000 : false),
  });
}

export interface AssetProjectContext {
  /** The project that owns the asset (may differ from the active project). */
  project: ProjectDto | null;
  /** Permission check against the asset's project (falls back to the active project). */
  can: (permission: Permission) => boolean;
  /** Delivery origin for building URLs, null until the project is known. */
  base: DeliveryBase | null;
  isOtherProject: boolean;
}

/** Resolves the asset's project from the workspace, fetching it when it is not in the switcher list. */
export function useAssetProject(asset: Pick<AssetDto, 'projectId'> | undefined): AssetProjectContext {
  const ws = useWorkspace();
  const { mediaUrl } = useConfig();
  const known = asset ? (ws.projects.find((p) => p.id === asset.projectId) ?? null) : null;
  const remote = useQuery({
    queryKey: qk.projects.detail(asset?.projectId ?? ''),
    queryFn: ({ signal }) => api.get<ProjectDto>(`/projects/${asset!.projectId}`, { signal }),
    enabled: !!asset && !known && !ws.isLoading,
    staleTime: 5 * 60_000,
  });
  const project = known ?? remote.data ?? null;
  const wsCan = ws.can;
  const can = useCallback(
    (permission: Permission) => (project ? project.permissions.includes(permission) : wsCan(permission)),
    [project, wsCan],
  );
  const base = useMemo(() => deliveryBaseFor(project, mediaUrl), [project, mediaUrl]);
  return { project, can, base, isOtherProject: !!asset && !!ws.projectId && asset.projectId !== ws.projectId };
}

const SIGNED_PREVIEW_TTL = 3600;

/**
 * A URL the browser can load for previews: the permanent public URL when the asset is PUBLIC
 * (and no transformation is requested), otherwise a 1-hour signed URL from POST /assets/:id/signed-url.
 */
export function useAssetMediaUrl(asset: AssetDto, options: { transformation?: string; enabled?: boolean } = {}) {
  const { transformation, enabled = true } = options;
  const direct = !transformation && asset.access === 'PUBLIC' && asset.url ? asset.url : null;
  const signed = useQuery({
    queryKey: qk.assets.sub(asset.id, 'signed-url', {
      version: asset.version,
      access: asset.access,
      publicId: asset.publicId,
      transformation: transformation ?? null,
    }),
    queryFn: () =>
      api.post<SignedUrlResult>(`/assets/${asset.id}/signed-url`, {
        expiresIn: SIGNED_PREVIEW_TTL,
        ...(transformation ? { transformation } : {}),
      }),
    enabled: enabled && !direct && isDeliverable(asset),
    staleTime: 45 * 60_000,
    gcTime: 50 * 60_000,
  });
  return {
    url: direct ?? signed.data?.url ?? null,
    isLoading: !direct && signed.isLoading,
    error: direct ? null : signed.error,
    refetch: signed.refetch,
  };
}

/** GET /assets/:id/derivatives (shared by the preview and the Derivatives tab). */
export function useDerivatives(assetId: string, enabled = true) {
  return useQuery({
    queryKey: qk.assets.sub(assetId, 'derivatives'),
    queryFn: ({ signal }) => api.get<DerivativeDto[]>(`/assets/${assetId}/derivatives`, { signal }),
    enabled,
  });
}

/** Authenticated download of the original (or of an older version) through the API. */
export function useAssetDownload(asset: Pick<AssetDto, 'id' | 'filename'>) {
  const mutation = useMutation({
    mutationFn: async (version?: number) => {
      const { blob, filename } = await api.blob(`/assets/${asset.id}/download`, version ? { query: { version } } : {});
      saveBlob(blob, filename ?? asset.filename);
      return filename ?? asset.filename;
    },
    onSuccess: (name) => toast.success('Download started', { description: name }),
    onError: (err) => toastError(err),
  });
  return { download: mutation.mutate, isPending: mutation.isPending, pendingVersion: mutation.isPending ? mutation.variables : undefined };
}

export interface InvalidateOptions {
  /** Refresh every per-asset query (versions, derivatives, embed, QR, shares…). */
  everything?: boolean;
  /** Extra `qk.assets.sub(id, part)` keys to refresh. */
  parts?: string[];
  folders?: boolean;
  jobs?: boolean;
}

/**
 * Invalidates the asset detail, its sub-resources and every asset list of its project
 * (`qk.assets.all(projectId)` also covers the tag counts and duplicate groups).
 */
export function useInvalidateAsset() {
  const queryClient = useQueryClient();
  return useCallback(
    (asset: Pick<AssetDto, 'id' | 'projectId'>, options: InvalidateOptions = {}) => {
      if (options.everything) {
        void queryClient.invalidateQueries({ queryKey: qk.assets.detail(asset.id) });
      } else {
        void queryClient.invalidateQueries({ queryKey: qk.assets.detail(asset.id), exact: true });
        for (const part of options.parts ?? []) void queryClient.invalidateQueries({ queryKey: qk.assets.sub(asset.id, part) });
      }
      void queryClient.invalidateQueries({ queryKey: qk.assets.all(asset.projectId) });
      if (options.folders) void queryClient.invalidateQueries({ queryKey: qk.folders.all(asset.projectId) });
      if (options.jobs) void queryClient.invalidateQueries({ queryKey: qk.jobs.all(asset.projectId) });
    },
    [queryClient],
  );
}

/** Writes a fresh AssetDto returned by a mutation into the detail cache. */
export function useSetAssetData() {
  const queryClient = useQueryClient();
  return useCallback((asset: AssetDto) => queryClient.setQueryData(qk.assets.detail(asset.id), asset), [queryClient]);
}
