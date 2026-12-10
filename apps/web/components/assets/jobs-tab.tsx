'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, ChevronDown, ListChecks, Lock, RotateCcw } from 'lucide-react';
import type { AssetDto, JobDto } from '@cloudmedia/shared';
import { JobStatusBadge } from '@/components/common/badges';
import { JsonView } from '@/components/common/code-block';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { JobList } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatMs, formatRelative, pluralize } from '@/lib/utils';
import { useAssetProject } from './use-asset';

function isRunning(job: Pick<JobDto, 'status'>): boolean {
  return job.status === 'QUEUED' || job.status === 'ACTIVE';
}

/**
 * GET /jobs?assetId=&projectId= (also filtered client-side by job.assetId). Polls every 3 s while a
 * job is queued or running, and refreshes the asset when one of its jobs finishes (new derivatives,
 * AI fields, status).
 */
export function useAssetJobs(asset: Pick<AssetDto, 'id' | 'projectId'>, enabled = true) {
  const queryClient = useQueryClient();
  const queryKey = qk.jobs.list(asset.projectId, { assetId: asset.id });
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<JobList>(queryKey);
      const page = await api.get<JobList>('/jobs', { query: { projectId: asset.projectId, assetId: asset.id, pageSize: 50 }, signal });
      const items = page.items.filter((job) => job.assetId === asset.id);
      const wasRunning = new Set(previous?.items.filter(isRunning).map((j) => j.id) ?? []);
      if (items.some((job) => wasRunning.has(job.id) && !isRunning(job))) {
        void queryClient.invalidateQueries({ queryKey: qk.assets.detail(asset.id) });
        void queryClient.invalidateQueries({ queryKey: qk.assets.all(asset.projectId) });
      }
      return { ...page, items };
    },
    enabled,
    refetchInterval: (query) => (query.state.data?.items.some(isRunning) ? 3000 : false),
  });
}

export function JobsTab({ asset }: { asset: AssetDto }) {
  const { can } = useAssetProject(asset);
  const canRead = can('jobs:read');
  const canManage = can('jobs:manage');
  const queryClient = useQueryClient();
  const jobs = useAssetJobs(asset, canRead);
  const [cancelling, setCancelling] = useState<JobDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.jobs.all(asset.projectId) });

  const retry = useMutation({
    mutationFn: (job: JobDto) => api.post<JobDto>(`/jobs/${job.id}/retry`),
    onSuccess: (job) => {
      toast.success('Job queued for retry', { description: job.type });
      refresh();
    },
    onError: (err) => toastError(err),
  });

  const cancel = async (job: JobDto) => {
    try {
      await api.post<JobDto>(`/jobs/${job.id}/cancel`);
      toast.success('Job cancelled', { description: job.type });
      refresh();
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  if (!canRead) {
    return (
      <EmptyState
        icon={Lock}
        title="Processing jobs are hidden"
        description="Your role does not include the “jobs:read” permission for this project."
      />
    );
  }
  if (jobs.isPending) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
    );
  }
  if (jobs.isError) return <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />;

  const items = jobs.data.items;
  if (!items.length) {
    return (
      <EmptyState
        icon={ListChecks}
        title="No jobs for this asset"
        description="Scanning, processing, transcoding, document and AI jobs started for this asset appear here."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span className="tabular-nums">{pluralize(items.length, 'job')}</span>
        {items.some(isRunning) ? <span className="text-xs">Refreshing every 3 seconds while jobs run</span> : null}
      </div>
      <ul className="space-y-3">
        {items.map((job) => (
          <li key={job.id}>
            <JobRow
              job={job}
              canManage={canManage}
              retrying={retry.isPending && retry.variables?.id === job.id}
              onRetry={() => retry.mutate(job)}
              onCancel={() => setCancelling(job)}
            />
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(open) => !open && setCancelling(null)}
        title="Cancel this job?"
        description={cancelling ? `The ${cancelling.type} job stops and its partial output is discarded.` : undefined}
        confirmLabel="Cancel job"
        onConfirm={() => (cancelling ? cancel(cancelling) : undefined)}
      />
    </div>
  );
}

function JobRow({
  job,
  canManage,
  retrying,
  onRetry,
  onCancel,
}: {
  job: JobDto;
  canManage: boolean;
  retrying: boolean;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const hasDetails = Object.keys(job.params ?? {}).length > 0 || (job.result && Object.keys(job.result).length > 0);
  return (
    <div className="rounded-lg border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-medium">{job.type}</span>
        <JobStatusBadge status={job.status} />
        <span className="text-xs text-muted-foreground" title={formatDateTime(job.createdAt)}>
          {formatRelative(job.createdAt)}
        </span>
        {canManage ? (
          <div className="ml-auto flex gap-1">
            {job.status === 'FAILED' || job.status === 'CANCELLED' ? (
              <Button variant="outline" size="sm" loading={retrying} onClick={onRetry}>
                {!retrying ? <RotateCcw /> : null} Retry
              </Button>
            ) : null}
            {isRunning(job) ? (
              <Button variant="outline" size="sm" onClick={onCancel}>
                <Ban /> Cancel
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {job.status === 'ACTIVE' ? (
        <div className="mt-3 flex items-center gap-3">
          <Progress value={job.progress} className="h-1.5" aria-label={`${job.type} progress`} />
          <span className="w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{Math.round(job.progress)}%</span>
        </div>
      ) : null}
      {job.error ? <p className="mt-2 text-sm wrap-break-word text-destructive">{job.error}</p> : null}
      <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <div className="flex gap-1">
          <dt>Queue</dt>
          <dd className="font-mono text-foreground">{job.queue}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Attempts</dt>
          <dd className="text-foreground">{job.attempts}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Duration</dt>
          <dd className="text-foreground">{formatMs(job.durationMs)}</dd>
        </div>
        {job.startedAt ? (
          <div className="flex gap-1">
            <dt>Started</dt>
            <dd className="text-foreground">{formatDateTime(job.startedAt)}</dd>
          </div>
        ) : null}
        {job.finishedAt ? (
          <div className="flex gap-1">
            <dt>Finished</dt>
            <dd className="text-foreground">{formatDateTime(job.finishedAt)}</dd>
          </div>
        ) : null}
      </dl>
      {hasDetails ? (
        <Collapsible className="mt-2">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs text-muted-foreground [&[data-state=open]>svg]:rotate-180">
              Parameters and result <ChevronDown className="size-3.5 transition-transform" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 grid gap-2 md:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Parameters</p>
              <JsonView value={job.params} className="max-h-64" />
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Result</p>
              <JsonView value={job.result ?? null} className="max-h-64" />
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
