'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Copy as CopyIcon,
  Download,
  Ellipsis,
  FileX,
  FolderInput,
  Globe,
  GlobeLock,
  Hash,
  Info,
  KeyRound,
  Link2,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  TriangleAlert,
  Upload,
  WandSparkles,
} from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import { AssetThumb, CATEGORY_ICONS } from '@/components/common/asset-thumb';
import { AccessBadge, AssetStatusBadge, EnvironmentBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api/client';
import { isNotFound, toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, copyToClipboard, formatBytes, formatDateTime } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { AiTab } from './ai-tab';
import { CopyAssetDialog, MoveAssetDialog, PublicIdDialog, ReplaceFileDialog, SignedUrlPopover } from './asset-dialogs';
import { AssetPreview } from './asset-preview';
import { CATEGORY_SINGULAR, isDeliverable, isProcessing, type AssetTab } from './asset-utils';
import { DeliveryTab } from './delivery-tab';
import { DerivativesTab } from './derivatives-tab';
import { DetailsTab } from './details-tab';
import { JobsTab } from './jobs-tab';
import { useAssetDownload, useAssetProject, useAssetQuery, useInvalidateAsset, useSetAssetData } from './use-asset';
import { VersionsTab } from './versions-tab';

export type { AssetTab } from './asset-utils';

const TAB_LABELS: Record<AssetTab, string> = {
  preview: 'Preview',
  details: 'Details',
  delivery: 'Delivery & share',
  versions: 'Versions',
  derivatives: 'Derivatives',
  jobs: 'Jobs',
  ai: 'AI',
};

/**
 * Full asset detail (header, actions, preview and tabs). Used inside the media library sheet
 * (`variant="sheet"`) and on /media/[id] (`variant="page"`).
 */
export function AssetDetail({
  assetId,
  variant,
  defaultTab,
  onTabChange,
}: {
  assetId: string;
  variant: 'sheet' | 'page';
  /** Initially selected tab (the page passes `?tab=`). */
  defaultTab?: AssetTab;
  /** Called when the user switches tabs (the page mirrors it into the URL). */
  onTabChange?: (tab: AssetTab) => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<AssetTab>(defaultTab ?? 'preview');
  const [purgedId, setPurgedId] = useState<string | null>(null);
  const purged = purgedId === assetId;
  const query = useAssetQuery(purged ? null : assetId);

  const changeTab = useCallback(
    (next: AssetTab) => {
      setTab(next);
      onTabChange?.(next);
    },
    [onTabChange],
  );

  const backLink = (
    <Button asChild variant="outline">
      <Link href="/media">
        <ArrowLeft /> Back to media library
      </Link>
    </Button>
  );

  if (purged) {
    return <EmptyState icon={Trash2} title="Asset deleted permanently" description="The file, its versions and every derivative were removed." action={backLink} />;
  }
  if (query.isPending) return <AssetDetailSkeleton />;
  if (query.isError) {
    if (isNotFound(query.error)) {
      return (
        <EmptyState
          icon={FileX}
          title="Asset not found"
          description="It may have been deleted permanently, or you no longer have access to its project."
          action={backLink}
        />
      );
    }
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }

  return (
    <AssetDetailView
      key={query.data.id}
      asset={query.data}
      variant={variant}
      tab={tab}
      onTabChange={changeTab}
      onPurged={() => {
        setPurgedId(assetId);
        if (variant === 'page') router.push('/media');
      }}
    />
  );
}

function AssetDetailSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading asset">
      <div className="flex items-start gap-3">
        <Skeleton className="size-12 rounded-md" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <div className="flex gap-1.5">
            <Skeleton className="h-5 w-16" />
            <Skeleton className="h-5 w-12" />
            <Skeleton className="h-5 w-14" />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-24" />
        ))}
      </div>
      <Skeleton className="h-9 w-full max-w-xl" />
      <Skeleton className="h-[min(60vh,640px)] min-h-64 w-full" />
    </div>
  );
}

type DialogKind = 'replace' | 'move' | 'copy' | 'publicId' | 'trash' | 'purge' | 'unpublish';

function AssetDetailView({
  asset,
  variant,
  tab,
  onTabChange,
  onPurged,
}: {
  asset: AssetDto;
  variant: 'sheet' | 'page';
  tab: AssetTab;
  onTabChange: (tab: AssetTab) => void;
  onPurged: () => void;
}) {
  const ws = useWorkspace();
  const queryClient = useQueryClient();
  const { can, project, isOtherProject } = useAssetProject(asset);
  const setData = useSetAssetData();
  const invalidate = useInvalidateAsset();
  const { download, isPending: downloading } = useAssetDownload(asset);
  const [dialog, setDialog] = useState<DialogKind | null>(null);

  const canWrite = can('assets:write');
  const canDelete = can('assets:delete');
  const canPublish = can('assets:publish');
  const deleted = !!asset.deletedAt;
  const deliverable = isDeliverable(asset);
  const CategoryIcon = CATEGORY_ICONS[asset.category];

  const favorite = useMutation({
    mutationFn: (next: boolean) =>
      next ? api.post<AssetDto>(`/assets/${asset.id}/favorite`) : api.delete<AssetDto>(`/assets/${asset.id}/favorite`),
    onSuccess: (updated, next) => {
      if (updated && typeof updated === 'object') setData(updated);
      invalidate(asset);
      toast.success(next ? 'Added to favorites' : 'Removed from favorites');
    },
    onError: (err) => toastError(err),
  });

  const publish = useMutation({
    mutationFn: () => api.post<AssetDto>(`/assets/${asset.id}/publish`),
    onSuccess: (updated) => {
      setData(updated);
      invalidate(updated, { everything: true });
      toast.success('Asset published', { description: 'Anyone with the URL can now view it.' });
    },
    onError: (err) => toastError(err),
  });

  const restore = useMutation({
    mutationFn: () => api.post<AssetDto>(`/assets/${asset.id}/restore`),
    onSuccess: (updated) => {
      setData(updated);
      invalidate(updated, { everything: true, folders: true });
      toast.success('Asset restored');
    },
    onError: (err) => toastError(err),
  });

  const unpublish = async () => {
    try {
      const updated = await api.post<AssetDto>(`/assets/${asset.id}/unpublish`);
      setData(updated);
      invalidate(updated, { everything: true });
      toast.success('Asset unpublished', { description: 'The public URL no longer works; cached copies were purged.' });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const trash = async () => {
    try {
      const updated = await api.delete<AssetDto>(`/assets/${asset.id}`);
      if (updated && typeof updated === 'object') setData(updated);
      invalidate(asset, { everything: true, folders: true });
      toast.success('Moved to the recycle bin', {
        action: {
          label: 'Undo',
          onClick: () => {
            api
              .post<AssetDto>(`/assets/${asset.id}/restore`)
              .then((restored) => {
                setData(restored);
                invalidate(restored, { everything: true, folders: true });
                toast.success('Asset restored');
              })
              .catch((err: unknown) => toastError(err));
          },
        },
      });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const purge = async () => {
    try {
      await api.delete(`/assets/${asset.id}`, { query: { permanent: true } });
      toast.success('Asset deleted permanently');
      onPurged();
      queryClient.removeQueries({ queryKey: qk.assets.detail(asset.id) });
      void queryClient.invalidateQueries({ queryKey: qk.assets.all(asset.projectId) });
      void queryClient.invalidateQueries({ queryKey: qk.folders.all(asset.projectId) });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const copyPublicUrl = async () => {
    if (!asset.url) return;
    if (await copyToClipboard(asset.url)) toast.success('URL copied', { description: asset.url });
    else toast.error('Copy failed — select the URL in the Delivery tab instead');
  };

  const headingClass = variant === 'page' ? 'text-2xl' : 'text-lg';
  const moreItems = !deleted && (canWrite || canDelete);

  return (
    <div className="min-w-0 space-y-5">
      {/* Header */}
      <div className="flex items-start gap-3">
        <AssetThumb asset={asset} className="size-12 shrink-0 rounded-md border sm:size-14" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start gap-1">
            {variant === 'page' ? (
              <h1 className={cn('min-w-0 flex-1 font-semibold tracking-tight wrap-break-word', headingClass)}>{asset.filename}</h1>
            ) : (
              <h2 className={cn('min-w-0 flex-1 font-semibold tracking-tight wrap-break-word', headingClass)}>{asset.filename}</h2>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={asset.favorite}
              aria-label={asset.favorite ? 'Remove from favorites' : 'Add to favorites'}
              title={asset.favorite ? 'Remove from favorites' : 'Add to favorites'}
              disabled={favorite.isPending}
              onClick={() => favorite.mutate(!asset.favorite)}
              className="shrink-0"
            >
              <Star className={cn('size-4', asset.favorite && 'fill-amber-400 text-amber-500')} />
            </Button>
          </div>
          <div className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <span className="truncate font-mono text-xs sm:text-sm" title={asset.publicId}>
              {asset.publicId}
            </span>
            <CopyButton value={asset.publicId} variant="ghost" size="icon-xs" toastMessage="Public ID copied" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">
              <CategoryIcon /> {CATEGORY_SINGULAR[asset.category]}
            </Badge>
            <Badge variant="outline" className="font-mono uppercase">
              {asset.format}
            </Badge>
            <AssetStatusBadge status={asset.status} />
            <AccessBadge access={asset.access} />
            {deleted ? <Badge variant="destructive">In recycle bin</Badge> : null}
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatBytes(asset.size)} · v{asset.version}
            </span>
          </div>
        </div>
      </div>

      {/* Notices */}
      {isOtherProject ? (
        <Alert variant="info">
          <Info />
          <AlertTitle>This asset belongs to another project</AlertTitle>
          <AlertDescription>
            <p>
              It lives in <span className="font-medium text-foreground">{project?.name ?? 'a different project'}</span>
              {project ? (
                <>
                  {' '}
                  <EnvironmentBadge environment={project.environment} short className="ml-1 align-middle" />
                </>
              ) : null}
              , not in the currently selected {ws.activeProject ? <span className="font-medium text-foreground">{ws.activeProject.name}</span> : 'project'}.
              Changes made here apply to the asset&apos;s own project.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}
      {deleted ? (
        <Alert variant="warning">
          <Trash2 />
          <AlertTitle>In the recycle bin</AlertTitle>
          <AlertDescription>
            <p>
              Deleted {formatDateTime(asset.deletedAt)}. It is no longer delivered and its share links were revoked.
              {project ? ` It is purged automatically after ${project.trashRetentionDays} days.` : ''}
            </p>
            {canDelete ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" loading={restore.isPending} onClick={() => restore.mutate()}>
                  {!restore.isPending ? <RotateCcw /> : null} Restore
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDialog('purge')}>
                  <Trash2 /> Delete permanently
                </Button>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {asset.status === 'QUARANTINED' ? (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>Quarantined</AlertTitle>
          <AlertDescription>
            <p>
              The malware scanner flagged this file
              {typeof asset.metadata.malware === 'string' ? (
                <>
                  {' '}
                  (<span className="font-mono">{asset.metadata.malware}</span>)
                </>
              ) : null}
              . It cannot be delivered, published or shared, and quarantined files are removed automatically after 30 days.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}
      {asset.status === 'FAILED' && !deleted ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Processing failed</AlertTitle>
          <AlertDescription>
            <p>The file was stored but could not be processed. Check the job error, then retry it or replace the file.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => onTabChange('jobs')}>
              View jobs
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {isProcessing(asset) && !deleted ? (
        <Alert variant="info">
          <Loader2 className="animate-spin" />
          <AlertTitle>{asset.status === 'UPLOADING' ? 'Upload in progress' : 'Scanning for malware'}</AlertTitle>
          <AlertDescription>This view refreshes automatically when processing finishes.</AlertDescription>
        </Alert>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" loading={downloading} onClick={() => download(undefined)}>
          {!downloading ? <Download /> : null} Download
        </Button>
        {deliverable ? (
          asset.access === 'PUBLIC' && asset.url ? (
            <Button variant="outline" size="sm" onClick={copyPublicUrl}>
              <Link2 /> Copy URL
            </Button>
          ) : (
            <SignedUrlPopover asset={asset} align="start">
              <Button variant="outline" size="sm">
                <KeyRound /> Copy signed URL
              </Button>
            </SignedUrlPopover>
          )
        ) : null}
        {canPublish && !deleted && asset.status !== 'QUARANTINED' ? (
          asset.access === 'PUBLIC' ? (
            <Button variant="outline" size="sm" onClick={() => setDialog('unpublish')}>
              <GlobeLock /> Unpublish
            </Button>
          ) : (
            <Button variant="outline" size="sm" loading={publish.isPending} onClick={() => publish.mutate()}>
              {!publish.isPending ? <Globe /> : null} Publish
            </Button>
          )
        ) : null}
        {asset.category === 'IMAGE' && deliverable && can('transform') ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/studio?asset=${asset.id}`}>
              <WandSparkles /> Open in Studio
            </Link>
          </Button>
        ) : null}
        {asset.category === 'IMAGE' && deliverable && can('ai:use') ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/ai?asset=${asset.id}`}>
              <Sparkles /> AI tools
            </Link>
          </Button>
        ) : null}
        {moreItems ? (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label="More actions">
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {canWrite ? (
                <>
                  <DropdownMenuItem onSelect={() => setDialog('replace')}>
                    <Upload /> Replace file…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('move')}>
                    <FolderInput /> Move to folder…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('copy')} disabled={asset.status !== 'READY'}>
                    <CopyIcon /> Copy to folder…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('publicId')}>
                    <Hash /> Change public ID…
                  </DropdownMenuItem>
                </>
              ) : null}
              {canWrite && canDelete ? <DropdownMenuSeparator /> : null}
              {canDelete ? (
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('trash')}>
                  <Trash2 /> Move to recycle bin
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {/* Tabs */}
      <Tabs value={tab} onValueChange={(value) => onTabChange(value as AssetTab)} className="gap-4">
        <TabsList className="w-full justify-start sm:w-fit">
          {(Object.keys(TAB_LABELS) as AssetTab[]).map((key) => (
            <TabsTrigger key={key} value={key} className="flex-none px-3">
              {TAB_LABELS[key]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="preview">
          <AssetPreview asset={asset} />
        </TabsContent>
        <TabsContent value="details">
          <DetailsTab asset={asset} onDialog={setDialog} />
        </TabsContent>
        <TabsContent value="delivery">
          <DeliveryTab asset={asset} />
        </TabsContent>
        <TabsContent value="versions">
          <VersionsTab asset={asset} onReplace={() => setDialog('replace')} />
        </TabsContent>
        <TabsContent value="derivatives">
          <DerivativesTab asset={asset} onShowJobs={() => onTabChange('jobs')} />
        </TabsContent>
        <TabsContent value="jobs">
          <JobsTab asset={asset} />
        </TabsContent>
        <TabsContent value="ai">
          <AiTab asset={asset} />
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <ReplaceFileDialog open={dialog === 'replace'} onOpenChange={(open) => setDialog(open ? 'replace' : null)} asset={asset} />
      <PublicIdDialog open={dialog === 'publicId'} onOpenChange={(open) => setDialog(open ? 'publicId' : null)} asset={asset} />
      {dialog === 'move' ? <MoveAssetDialog open onOpenChange={(open) => setDialog(open ? 'move' : null)} asset={asset} /> : null}
      {dialog === 'copy' ? <CopyAssetDialog open onOpenChange={(open) => setDialog(open ? 'copy' : null)} asset={asset} /> : null}
      <ConfirmDialog
        open={dialog === 'unpublish'}
        onOpenChange={(open) => setDialog(open ? 'unpublish' : null)}
        title="Unpublish this asset?"
        description="The public URL stops working immediately and cached copies are purged. Signed URLs and share links keep working."
        confirmLabel="Unpublish"
        onConfirm={unpublish}
      />
      <ConfirmDialog
        open={dialog === 'trash'}
        onOpenChange={(open) => setDialog(open ? 'trash' : null)}
        title="Move to the recycle bin?"
        description={`“${asset.filename}” stops being delivered and its share links are revoked. You can restore it from the recycle bin${project ? ` within ${project.trashRetentionDays} days` : ''}.`}
        confirmLabel="Move to recycle bin"
        onConfirm={trash}
      />
      <ConfirmDialog
        open={dialog === 'purge'}
        onOpenChange={(open) => setDialog(open ? 'purge' : null)}
        title="Delete permanently?"
        description={`“${asset.filename}”, all of its versions and every derivative are erased. This cannot be undone.`}
        confirmLabel="Delete permanently"
        onConfirm={purge}
      />
    </div>
  );
}
