'use client';

import { useMemo, useState } from 'react';
import { CircleCheck, Copy, Files, Folder, HardDrive, PanelRightOpen, ShieldCheck, Trash2 } from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import type { DuplicateGroup } from '@/lib/api-contract-extensions';
import { AssetThumb } from '@/components/common/asset-thumb';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { StatCard } from '@/components/common/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { toastError } from '@/lib/errors';
import { formatBytes, formatDate, formatNumber, pluralize } from '@/lib/utils';
import { uploaderName } from './asset-bits';
import { duplicateStats, useBulkAction } from './media-data';

type PendingAction = { kind: 'keep'; keep: AssetDto; others: AssetDto[] } | { kind: 'trash'; asset: AssetDto };

/** GET /assets/duplicates → groups of identical files (same SHA-256) side by side. */
export function DuplicatesView({
  projectId,
  groups,
  isLoading,
  error,
  onRetry,
  canDelete,
  onOpen,
}: {
  projectId: string;
  groups: DuplicateGroup[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  canDelete: boolean;
  onOpen: (asset: AssetDto) => void;
}) {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const names = useMemo(() => new Map((groups ?? []).flatMap((g) => g.assets.map((a) => [a.id, a.filename] as const))), [groups]);
  const bulk = useBulkAction(projectId, (id) => names.get(id));

  const totals = useMemo(() => {
    let copies = 0;
    let wasted = 0;
    for (const g of groups ?? []) {
      const s = duplicateStats(g);
      copies += Math.max(0, s.count - 1);
      wasted += s.wastedBytes;
    }
    return { groups: groups?.length ?? 0, copies, wasted };
  }, [groups]);

  if (error) return <ErrorState error={error} onRetry={onRetry} title="Could not load duplicates" />;

  if (!isLoading && groups && groups.length === 0) {
    return (
      <EmptyState
        icon={CircleCheck}
        title="No duplicates found"
        description="Every file here is unique — no storage is spent on identical copies. Duplicates are detected by comparing SHA-256 content hashes."
      />
    );
  }

  const confirm = async () => {
    if (!pending) return;
    const ids = pending.kind === 'keep' ? pending.others.map((a) => a.id) : [pending.asset.id];
    try {
      await bulk.mutateAsync({ action: 'delete', ids });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Duplicate groups" value={formatNumber(totals.groups)} icon={Files} loading={isLoading} />
        <StatCard label="Redundant copies" value={formatNumber(totals.copies)} icon={Copy} loading={isLoading} />
        <StatCard label="Reclaimable storage" value={formatBytes(totals.wasted)} icon={HardDrive} loading={isLoading} hint="Freed when the extra copies are purged" />
      </div>

      {isLoading
        ? Array.from({ length: 2 }, (_, i) => (
            <Card key={i} className="gap-4 py-4">
              <CardHeader className="px-4">
                <Skeleton className="h-5 w-56" />
                <Skeleton className="h-4 w-40" />
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 px-4 sm:grid-cols-3 lg:grid-cols-4">
                {Array.from({ length: 3 }, (_, j) => (
                  <Skeleton key={j} className="aspect-[4/3] w-full" />
                ))}
              </CardContent>
            </Card>
          ))
        : (groups ?? []).map((group) => {
            const stats = duplicateStats(group);
            const oldest = group.assets.reduce<AssetDto | null>((acc, a) => (!acc || a.createdAt < acc.createdAt ? a : acc), null);
            return (
              <Card key={group.sha256} className="gap-4 py-4">
                <CardHeader className="px-4">
                  <CardTitle className="text-sm">
                    {pluralize(stats.count, 'identical file')} · {formatBytes(stats.size)} each
                  </CardTitle>
                  <CardDescription className="flex min-w-0 items-center gap-1">
                    <span className="truncate font-mono text-xs" title={group.sha256}>
                      SHA-256 {group.sha256.slice(0, 20)}…
                    </span>
                    <CopyButton value={group.sha256} variant="ghost" size="icon-xs" toastMessage="SHA-256 copied" />
                  </CardDescription>
                  <CardAction>
                    <Badge variant="warning" className="tabular-nums">
                      {formatBytes(stats.wastedBytes)} reclaimable
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-3 px-4 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                  {group.assets.map((asset) => {
                    const others = group.assets.filter((a) => a.id !== asset.id);
                    return (
                      <div key={asset.id} className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-background">
                        <button
                          type="button"
                          className="relative block w-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          onClick={() => onOpen(asset)}
                          aria-label={`Open ${asset.filename}`}
                        >
                          <AssetThumb asset={asset} className="aspect-[4/3] w-full" />
                          {oldest?.id === asset.id ? (
                            <Badge variant="secondary" className="absolute top-2 left-2 shadow-sm">
                              Oldest
                            </Badge>
                          ) : null}
                        </button>
                        <div className="min-w-0 flex-1 space-y-1 p-2.5 text-xs">
                          <p className="truncate text-sm font-medium" title={asset.filename}>
                            {asset.filename}
                          </p>
                          <p className="truncate font-mono text-muted-foreground" title={asset.publicId}>
                            {asset.publicId}
                          </p>
                          <p className="flex min-w-0 items-center gap-1 text-muted-foreground">
                            <Folder className="size-3.5 shrink-0" aria-hidden />
                            <span className="truncate">{asset.folderPath || 'Home'}</span>
                          </p>
                          <p className="truncate text-muted-foreground">
                            {formatDate(asset.createdAt)} · {uploaderName(asset)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 border-t p-1.5">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpen(asset)}>
                            <PanelRightOpen /> Open
                          </Button>
                          {canDelete ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={others.length === 0 || bulk.isPending}
                                onClick={() => setPending({ kind: 'keep', keep: asset, others })}
                              >
                                <ShieldCheck /> Keep only this
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                className="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`Move ${asset.filename} to the recycle bin`}
                                title="Move to recycle bin"
                                disabled={group.assets.length <= 1 || bulk.isPending}
                                onClick={() => setPending({ kind: 'trash', asset })}
                              >
                                <Trash2 />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            );
          })}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={
          pending?.kind === 'keep'
            ? `Keep “${pending.keep.filename}” and move ${pluralize(pending.others.length, 'copy', 'copies')} to the recycle bin?`
            : `Move “${pending?.kind === 'trash' ? pending.asset.filename : ''}” to the recycle bin?`
        }
        description={
          pending?.kind === 'keep' ? (
            <div className="space-y-2">
              <p>These copies will be moved to the recycle bin (they can be restored from there):</p>
              <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                {pending.others.map((a) => (
                  <li key={a.id} className="break-all">
                    <span className="font-mono text-xs">{a.publicId}</span>
                  </li>
                ))}
              </ul>
              <p>Update any references to the removed copies so they point at the kept asset.</p>
            </div>
          ) : (
            'The other identical copies are kept. You can restore this one from the recycle bin.'
          )
        }
        confirmLabel="Move to recycle bin"
        onConfirm={confirm}
      />
    </div>
  );
}
