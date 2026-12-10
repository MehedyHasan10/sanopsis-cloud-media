'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, X } from 'lucide-react';
import { toast } from 'sonner';
import type { AssetDto, JobDto } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { JobStatusBadge } from '@/components/common/badges';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatMs, formatRelative } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { AI_OPERATION_INFO, hasAnyResult, isTerminalStatus, jobOperations, parseAiResult } from './ai-operations';
import { AiResults } from './ai-results';

export interface AiRunEntry {
  key: string;
  assetId: string | null;
  /** Null when starting the job failed. */
  job: JobDto | null;
  error: unknown;
}

function AssetHeader({ asset, assetId, loading }: { asset: AssetDto | null; assetId: string | null; loading: boolean }) {
  if (loading) {
    return (
      <div className="flex items-center gap-3">
        <Skeleton className="size-12 rounded-md" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-3">
      {asset ? <AssetThumb asset={asset} className="size-12 shrink-0 rounded-md border" /> : <div className="size-12 shrink-0 rounded-md border bg-muted" />}
      <div className="min-w-0">
        {assetId ? (
          <Link href={`/media/${assetId}`} className="block truncate font-medium hover:underline">
            {asset?.filename ?? 'Asset'}
          </Link>
        ) : (
          <p className="truncate font-medium">Asset</p>
        )}
        {asset ? (
          <p className="truncate text-xs text-muted-foreground tabular-nums">
            {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
            {asset.format.toUpperCase()}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function AiJobCard({ entry, projectId, onDismiss }: { entry: AiRunEntry; projectId: string; onDismiss: () => void }) {
  const assetQuery = useQuery({
    queryKey: qk.assets.detail(entry.assetId ?? ''),
    queryFn: ({ signal }) => api.get<AssetDto>(`/assets/${entry.assetId}`, { projectId, signal }),
    enabled: !!entry.assetId,
  });
  const asset = assetQuery.data ?? null;

  return (
    <Card className="gap-4 py-4">
      <CardContent className="space-y-4 px-4">
        <div className="flex items-start justify-between gap-3">
          <AssetHeader asset={asset} assetId={entry.assetId} loading={!!entry.assetId && assetQuery.isPending} />
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss result" onClick={onDismiss}>
            <X />
          </Button>
        </div>
        {entry.job ? (
          <JobBody job={entry.job} asset={asset} projectId={projectId} />
        ) : (
          <ErrorState error={entry.error} title="The AI job could not be started" compact />
        )}
      </CardContent>
    </Card>
  );
}

function JobBody({ job: initial, asset, projectId }: { job: JobDto; asset: AssetDto | null; projectId: string }) {
  const queryClient = useQueryClient();
  const { can } = useWorkspace();

  const jobQuery = useQuery({
    queryKey: qk.jobs.detail(initial.id),
    queryFn: ({ signal }) => api.get<JobDto>(`/jobs/${initial.id}`, { projectId, signal }),
    initialData: initial,
    refetchInterval: (query) => (isTerminalStatus(query.state.data?.status) ? false : 1500),
    refetchIntervalInBackground: false,
  });
  const job = jobQuery.data;

  // Refresh the asset and lists once, when this card sees the job finish.
  const sawRunning = useRef(!isTerminalStatus(initial.status));
  useEffect(() => {
    if (!isTerminalStatus(job.status) || !sawRunning.current) return;
    sawRunning.current = false;
    if (job.assetId) void queryClient.invalidateQueries({ queryKey: qk.assets.detail(job.assetId) });
    void queryClient.invalidateQueries({ queryKey: qk.assets.all(projectId) });
    void queryClient.invalidateQueries({ queryKey: qk.jobs.all(projectId) });
  }, [job.status, job.assetId, projectId, queryClient]);

  const cancel = useMutation({
    mutationFn: () => api.post<JobDto | undefined>(`/jobs/${job.id}/cancel`, undefined, { projectId }),
    onSuccess: (updated) => {
      if (updated && typeof updated === 'object' && 'status' in updated) queryClient.setQueryData(qk.jobs.detail(job.id), updated);
      else void queryClient.invalidateQueries({ queryKey: qk.jobs.detail(job.id) });
      toast.success('Job cancelled');
    },
    onError: (err) => toastError(err),
  });

  const running = !isTerminalStatus(job.status);
  const progress = job.status === 'COMPLETED' ? 100 : Math.min(100, Math.max(0, job.progress <= 1 && job.progress > 0 && !Number.isInteger(job.progress) ? job.progress * 100 : job.progress));
  const operations = jobOperations(job.params);
  const parsed = parseAiResult(job.result);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <JobStatusBadge status={job.status} />
          <span className="font-mono text-xs text-muted-foreground">{job.type}</span>
          <span className="text-xs text-muted-foreground">
            · started {formatRelative(job.startedAt ?? job.createdAt)}
            {job.durationMs !== null ? ` · took ${formatMs(job.durationMs)}` : ''}
          </span>
          {running && can('jobs:manage') ? (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => cancel.mutate()} loading={cancel.isPending}>
              {cancel.isPending ? null : <Ban />} Cancel
            </Button>
          ) : null}
        </div>
        {running ? (
          <div className="flex items-center gap-3">
            <Progress value={progress} className="h-1.5" aria-label="Job progress" />
            <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{Math.round(progress)}%</span>
          </div>
        ) : null}
        {operations.length ? (
          <div className="flex flex-wrap gap-1.5">
            {operations.map((op) => (
              <Badge key={op} variant="outline">
                {AI_OPERATION_INFO[op].label}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      {jobQuery.isError ? <ErrorState error={jobQuery.error} title="Job status could not be refreshed" onRetry={() => void jobQuery.refetch()} compact /> : null}

      {job.status === 'FAILED' ? (
        <Alert variant="destructive">
          <AlertTitle>The job failed</AlertTitle>
          <AlertDescription>{job.error ?? 'The server did not report an error message.'}</AlertDescription>
        </Alert>
      ) : null}
      {job.status === 'CANCELLED' ? <p className="text-sm text-muted-foreground">This job was cancelled before it finished.</p> : null}

      {hasAnyResult(parsed) ? (
        <AiResults result={parsed} asset={asset} assetId={job.assetId} projectId={projectId} />
      ) : job.status === 'COMPLETED' ? (
        <p className="text-sm text-muted-foreground">The job finished without returning results.</p>
      ) : null}
    </div>
  );
}
