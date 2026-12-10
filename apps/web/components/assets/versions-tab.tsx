'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, History, RotateCcw, Upload } from 'lucide-react';
import type { AssetDto, AssetVersionDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatDateTime, formatNumber, formatRelative, pluralize } from '@/lib/utils';
import { shortHash } from './asset-utils';
import { useAssetDownload, useAssetProject, useInvalidateAsset, useSetAssetData } from './use-asset';

export function VersionsTab({ asset, onReplace }: { asset: AssetDto; onReplace: () => void }) {
  const { can } = useAssetProject(asset);
  const canWrite = can('assets:write') && !asset.deletedAt;
  const setData = useSetAssetData();
  const invalidate = useInvalidateAsset();
  const { download, pendingVersion, isPending: downloading } = useAssetDownload(asset);
  const [restoring, setRestoring] = useState<AssetVersionDto | null>(null);

  const versions = useQuery({
    queryKey: qk.assets.sub(asset.id, 'versions'),
    queryFn: ({ signal }) => api.get<AssetVersionDto[]>(`/assets/${asset.id}/versions`, { signal }),
  });

  const restore = async (version: AssetVersionDto) => {
    try {
      const updated = await api.post<AssetDto>(`/assets/${asset.id}/versions/${version.version}/restore`);
      setData(updated);
      invalidate(updated, { everything: true });
      toast.success(`Version ${version.version} restored`, { description: `Saved as the new version ${updated.version}.` });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-semibold">Version history</h3>
          <p className="text-sm text-muted-foreground">Every replacement keeps the previous file. Restoring copies an old version into a new one.</p>
        </div>
        {canWrite ? (
          <Button variant="outline" onClick={onReplace}>
            <Upload /> Replace file
          </Button>
        ) : null}
      </div>

      {versions.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : versions.isError ? (
        <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
      ) : !versions.data.length ? (
        <EmptyState icon={History} title="No versions recorded" description="Versions are created when the file is uploaded or replaced." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Version</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Dimensions</TableHead>
                  <TableHead>SHA-256</TableHead>
                  <TableHead>Comment</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {versions.data.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-medium tabular-nums">v{v.version}</span>
                      {v.current ? (
                        <Badge variant="success" className="ml-2">
                          Current
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-[14rem]">
                      <div className="truncate" title={v.filename}>
                        {v.filename}
                      </div>
                      <div className="text-xs text-muted-foreground uppercase">{v.format}</div>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums" title={`${formatNumber(v.size)} bytes`}>
                      {formatBytes(v.size)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{v.width && v.height ? `${v.width} × ${v.height}` : '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <code className="font-mono text-xs" title={v.sha256}>
                          {shortHash(v.sha256, 10)}
                        </code>
                        <CopyButton value={v.sha256} variant="ghost" size="icon-xs" />
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[16rem]">
                      <span className="line-clamp-2 text-sm text-muted-foreground" title={v.comment ?? undefined}>
                        {v.comment ?? '—'}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm" title={formatDateTime(v.createdAt)}>
                      {formatRelative(v.createdAt)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Download version ${v.version}`}
                          title="Download this version"
                          loading={pendingVersion === v.version}
                          disabled={downloading}
                          onClick={() => download(v.version)}
                        >
                          {pendingVersion !== v.version ? <Download /> : null}
                        </Button>
                        {canWrite && !v.current ? (
                          <Button variant="outline" size="sm" onClick={() => setRestoring(v)}>
                            <RotateCcw /> Restore
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {pluralize(versions.data.length, 'version')} · {formatBytes(versions.data.reduce((sum, v) => sum + v.size, 0))} stored in total
          </p>
        </>
      )}

      <ConfirmDialog
        open={!!restoring}
        onOpenChange={(open) => !open && setRestoring(null)}
        title={restoring ? `Restore version ${restoring.version}?` : 'Restore version'}
        description="The old file becomes a new current version. Cached derivatives are regenerated and the public URL stays the same; the history is kept."
        confirmLabel="Restore version"
        destructive={false}
        onConfirm={() => (restoring ? restore(restoring) : undefined)}
      />
    </div>
  );
}
