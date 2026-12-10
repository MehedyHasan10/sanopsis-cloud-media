'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bot, ImagePlus, Images, Info, Sparkles, Trash2, Waypoints, X } from 'lucide-react';
import { toast } from 'sonner';
import type { AssetDto, JobDto } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { ImageAssetPicker } from '@/components/studio/image-asset-picker';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { AiOperation, SystemStatus } from '@/lib/api-contract-extensions';
import { errorMessage, toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { AiJobCard, type AiRunEntry } from './ai-job-card';
import { AI_OPERATION_INFO, AI_OPERATIONS, moderationVariant } from './ai-operations';
import { RecentAiJobs } from './recent-ai-jobs';
import { SimilarAssets } from './similar-assets';

export function AiView() {
  return (
    <>
      <PageHeader
        title="AI Tools"
        description="Tag, caption, read, moderate and index images, remove backgrounds and score quality — results can be applied to the assets."
      />
      <RequireProject permission="ai:use">{({ projectId }) => <AiWorkspace key={projectId} projectId={projectId} />}</RequireProject>
    </>
  );
}

function AiWorkspace({ projectId }: { projectId: string }) {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { can } = useWorkspace();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const id = searchParams.get('asset');
    return id ? [id] : [];
  });
  const [operations, setOperations] = useState<AiOperation[]>(['tag', 'caption']);
  const [runs, setRuns] = useState<AiRunEntry[]>([]);

  // Capabilities -----------------------------------------------------------------------------
  const statusQuery = useQuery({
    queryKey: qk.system.status,
    queryFn: ({ signal }) => api.get<SystemStatus>('/system/status', { signal }),
    staleTime: 60_000,
    retry: 1,
  });
  const aiEnabled = statusQuery.data?.capabilities?.ai;
  const available = useMemo(() => {
    const ops = statusQuery.data?.capabilities?.aiOperations;
    return Array.isArray(ops) && ops.length ? new Set<string>(ops) : null;
  }, [statusQuery.data]);
  const isAvailable = (op: AiOperation) => !available || available.has(op);
  const effectiveOps = operations.filter(isAvailable);

  // Selected assets ----------------------------------------------------------------------------
  const assetQueries = useQueries({
    queries: selectedIds.map((id) => ({
      queryKey: qk.assets.detail(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AssetDto>(`/assets/${id}`, { projectId, signal }),
    })),
  });
  const runnable = assetQueries.map((q) => q.data).filter((a): a is AssetDto => !!a && a.category === 'IMAGE');

  const addAsset = (asset: AssetDto) => {
    queryClient.setQueryData(qk.assets.detail(asset.id), asset);
    setSelectedIds((prev) => (prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id]));
  };
  const removeAsset = (id: string) => setSelectedIds((prev) => prev.filter((x) => x !== id));

  // Run ------------------------------------------------------------------------------------------
  const run = useMutation({
    mutationFn: async () => {
      const targets = runnable;
      const ops = effectiveOps;
      const settled = await Promise.allSettled(targets.map((a) => api.post<JobDto>(`/assets/${a.id}/ai`, { operations: ops }, { projectId })));
      return settled.map((r, i) => ({ asset: targets[i]!, result: r }));
    },
    onSuccess: (items) => {
      const entries: AiRunEntry[] = items.map(({ asset, result }) =>
        result.status === 'fulfilled'
          ? { key: result.value.id, assetId: asset.id, job: result.value, error: null }
          : { key: `failed-${asset.id}`, assetId: asset.id, job: null, error: result.reason },
      );
      setRuns((prev) => [...entries, ...prev.filter((p) => !entries.some((e) => e.key === p.key))]);
      const failed = items.filter((i) => i.result.status === 'rejected');
      const started = items.length - failed.length;
      if (started) toast.success(`Started ${pluralize(started, 'AI job')}`);
      if (failed.length) {
        const first = failed[0]!.result;
        toastError(first.status === 'rejected' ? first.reason : null, `${pluralize(failed.length, 'job')} could not be started`);
      }
      void queryClient.invalidateQueries({ queryKey: qk.jobs.all(projectId) });
    },
    onError: (err) => toastError(err),
  });

  const openJob = (job: JobDto) => {
    setRuns((prev) => (prev.some((r) => r.key === job.id) ? prev : [{ key: job.id, assetId: job.assetId, job, error: null }, ...prev]));
  };
  const openIds = useMemo(() => new Set(runs.map((r) => r.key)), [runs]);

  const canRun = runnable.length > 0 && effectiveOps.length > 0 && !run.isPending;

  return (
    <div className="space-y-6">
      {statusQuery.isError ? (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>AI availability could not be checked</AlertTitle>
          <AlertDescription>
            {errorMessage(statusQuery.error)} You can still start jobs; the server reports an error if AI is unavailable.
          </AlertDescription>
        </Alert>
      ) : aiEnabled === false ? (
        <Alert variant="warning">
          <Bot />
          <AlertTitle>The AI service is not enabled on this server</AlertTitle>
          <AlertDescription>
            AI processing is switched off (AI_ENABLED). An administrator can enable it in the server configuration. You can still try an operation — the job
            will fail with the server’s error message.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {/* Images ------------------------------------------------------------------------------ */}
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Images className="size-4 text-muted-foreground" aria-hidden />
                Images
              </CardTitle>
              <CardDescription>Choose one or more images. Existing AI data on each image is shown below it.</CardDescription>
              <CardAction>
                <Button size="sm" variant="outline" onClick={() => setPickerOpen(true)}>
                  <ImagePlus /> Add images
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {selectedIds.length === 0 ? (
                <EmptyState
                  icon={ImagePlus}
                  title="No images selected"
                  description="Add images from this project to analyze them."
                  action={
                    <Button onClick={() => setPickerOpen(true)}>
                      <ImagePlus /> Add images
                    </Button>
                  }
                  className="py-8"
                />
              ) : (
                <ul className="space-y-3">
                  {selectedIds.map((id, i) => {
                    const q = assetQueries[i];
                    return (
                      <SelectedAsset
                        key={id}
                        assetId={id}
                        projectId={projectId}
                        asset={q?.data ?? null}
                        loading={q?.isPending ?? true}
                        error={q?.error ?? null}
                        onRetry={() => void q?.refetch()}
                        onRemove={() => removeAsset(id)}
                      />
                    );
                  })}
                </ul>
              )}
            </CardContent>
            {selectedIds.length > 1 ? (
              <CardFooter className="justify-end">
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                  <Trash2 /> Clear all
                </Button>
              </CardFooter>
            ) : null}
          </Card>

          {/* Operations -------------------------------------------------------------------------- */}
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="size-4 text-muted-foreground" aria-hidden />
                Operations
              </CardTitle>
              <CardDescription>One job per image runs every selected operation.</CardDescription>
              <CardAction className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setOperations(AI_OPERATIONS.filter(isAvailable))}>
                  All
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOperations([])}>
                  None
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-3 sm:grid-cols-2">
                {AI_OPERATIONS.map((op) => {
                  const info = AI_OPERATION_INFO[op];
                  const Icon = info.icon;
                  const disabled = !isAvailable(op);
                  const checked = operations.includes(op) && !disabled;
                  const id = `ai-op-${op}`;
                  return (
                    <li key={op}>
                      <label
                        htmlFor={id}
                        className={cn(
                          'flex h-full cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                          checked ? 'border-primary/60 bg-primary/5' : 'hover:bg-accent/40',
                          disabled && 'cursor-not-allowed opacity-60',
                        )}
                      >
                        <Checkbox
                          id={id}
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(v) => setOperations((prev) => (v === true ? [...new Set([...prev, op])] : prev.filter((o) => o !== op)))}
                          className="mt-0.5"
                        />
                        <span className="min-w-0 space-y-0.5">
                          <span className="flex items-center gap-1.5 text-sm font-medium">
                            <Icon className="size-4 text-muted-foreground" aria-hidden />
                            {info.label}
                          </span>
                          <span className="block text-xs text-muted-foreground">{info.description}</span>
                          {disabled ? <span className="block text-xs font-medium text-warning">Not available on this server</span> : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
            <CardFooter className="flex flex-col items-stretch gap-3 border-t sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                {runnable.length && effectiveOps.length
                  ? `${pluralize(effectiveOps.length, 'operation')} on ${pluralize(runnable.length, 'image')}`
                  : !runnable.length
                    ? 'Add at least one image.'
                    : 'Select at least one operation.'}
              </p>
              <Button onClick={() => run.mutate()} disabled={!canRun} loading={run.isPending}>
                {run.isPending ? null : <Sparkles />} Run AI
              </Button>
            </CardFooter>
          </Card>

          {/* Results ----------------------------------------------------------------------------- */}
          {runs.length ? (
            <section className="space-y-3" aria-labelledby="ai-results-heading">
              <div className="flex items-center justify-between gap-2">
                <h2 id="ai-results-heading" className="text-lg font-semibold tracking-tight">
                  Results
                </h2>
                <Button size="sm" variant="ghost" onClick={() => setRuns([])}>
                  Clear results
                </Button>
              </div>
              {runs.map((entry) => (
                <AiJobCard key={entry.key} entry={entry} projectId={projectId} onDismiss={() => setRuns((prev) => prev.filter((r) => r.key !== entry.key))} />
              ))}
            </section>
          ) : null}
        </div>

        <div className="min-w-0 space-y-6">
          {can('jobs:read') ? (
            <RecentAiJobs projectId={projectId} onOpen={openJob} openIds={openIds} />
          ) : (
            <Alert variant="info">
              <Info />
              <AlertTitle>Job history hidden</AlertTitle>
              <AlertDescription>Your role cannot list processing jobs. Results of jobs you start here still appear on the left.</AlertDescription>
            </Alert>
          )}
        </div>
      </div>

      <ImageAssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        projectId={projectId}
        onSelect={addAsset}
        selectedIds={selectedIds}
        keepOpen
        title="Add images"
        description="Click images to add or remove them, then press Done."
      />
    </div>
  );
}

function SelectedAsset({
  assetId,
  projectId,
  asset,
  loading,
  error,
  onRetry,
  onRemove,
}: {
  assetId: string;
  projectId: string;
  asset: AssetDto | null;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const [showSimilar, setShowSimilar] = useState(false);
  const removeButton = (
    <Button variant="ghost" size="icon-sm" aria-label="Remove image from selection" onClick={onRemove} className="shrink-0">
      <X />
    </Button>
  );

  if (loading) {
    return (
      <li className="flex items-center gap-3 rounded-lg border p-3">
        <Skeleton className="size-16 rounded-md" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-32" />
        </div>
      </li>
    );
  }
  if (error || !asset) {
    return (
      <li className="flex items-start gap-3 rounded-lg border p-3">
        <ErrorState error={error} title="Image could not be loaded" onRetry={onRetry} compact className="flex-1" />
        {removeButton}
      </li>
    );
  }

  const isImage = asset.category === 'IMAGE';
  const aiTags = asset.aiTags ?? [];
  const hasAiData = aiTags.length > 0 || !!asset.ocrText || !!asset.moderationStatus || !!asset.altText;

  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-3">
        <AssetThumb asset={asset} className="size-16 shrink-0 rounded-md border" />
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={`/media/${asset.id}`} className="block truncate font-medium hover:underline" title={asset.filename}>
            {asset.filename}
          </Link>
          <p className="truncate font-mono text-xs text-muted-foreground">{asset.publicId}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
            {asset.format.toUpperCase()}
          </p>
          {!isImage ? (
            <p className="text-xs font-medium text-destructive">Only images can be analyzed — this asset will be skipped.</p>
          ) : asset.status !== 'READY' ? (
            <p className="text-xs font-medium text-warning">This image is still processing ({asset.status.toLowerCase()}).</p>
          ) : null}
        </div>
        {removeButton}
      </div>

      {isImage ? (
        <div className="space-y-2 rounded-md bg-muted/40 p-2.5 text-xs">
          {hasAiData ? (
            <dl className="space-y-1.5">
              {asset.moderationStatus ? (
                <div className="flex items-center gap-2">
                  <dt className="text-muted-foreground">Moderation</dt>
                  <dd>
                    <Badge variant={moderationVariant(asset.moderationStatus)} className="capitalize">
                      {asset.moderationStatus.toLowerCase()}
                    </Badge>
                  </dd>
                </div>
              ) : null}
              {aiTags.length ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <dt className="text-muted-foreground">AI tags</dt>
                  <dd className="flex flex-wrap gap-1">
                    {aiTags.slice(0, 12).map((t) => (
                      <Badge key={t} variant="secondary" className="font-normal">
                        {t}
                      </Badge>
                    ))}
                    {aiTags.length > 12 ? <Badge variant="muted">+{aiTags.length - 12}</Badge> : null}
                  </dd>
                </div>
              ) : null}
              {asset.altText ? (
                <div className="flex gap-2">
                  <dt className="shrink-0 text-muted-foreground">Alt text</dt>
                  <dd className="line-clamp-2">{asset.altText}</dd>
                </div>
              ) : null}
              {asset.ocrText ? (
                <div className="flex gap-2">
                  <dt className="shrink-0 text-muted-foreground">OCR text</dt>
                  <dd className="line-clamp-2 font-mono">{asset.ocrText}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <p className="text-muted-foreground">No AI data on this image yet.</p>
          )}
          <div>
            {showSimilar ? (
              <SimilarAssets assetId={assetId} projectId={projectId} autoLoad />
            ) : (
              <Button size="sm" variant="ghost" className="-ml-2 h-7" onClick={() => setShowSimilar(true)}>
                <Waypoints /> Similar images
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}
