'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Inbox, RotateCw, Trash2 } from 'lucide-react';
import type { Paginated } from '@cloudmedia/shared';
import type { QueueJobDto, QueueJobState, QueueSummary } from '@/lib/api-contract-extensions';
import { CodeBlock, JsonView } from '@/components/common/code-block';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatCompact, formatDateTime, formatRelative } from '@/lib/utils';

export const JOB_STATES: QueueJobState[] = ['waiting', 'active', 'delayed', 'failed', 'completed', 'paused'];

const STATE_VARIANT: Record<QueueJobState, 'muted' | 'info' | 'warning' | 'destructive' | 'success' | 'secondary'> = {
  waiting: 'muted',
  active: 'info',
  delayed: 'warning',
  failed: 'destructive',
  completed: 'success',
  paused: 'secondary',
};

export function JobStateBadge({ state }: { state: QueueJobState }) {
  return <Badge variant={STATE_VARIANT[state] ?? 'outline'}>{state}</Badge>;
}

/** Retry / remove mutations for queue jobs; invalidates every admin queue view. */
export function useQueueJobActions() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: qk.admin.section('queues') });
    void queryClient.invalidateQueries({ queryKey: qk.admin.section('queue-jobs') });
    void queryClient.invalidateQueries({ queryKey: qk.admin.section('failed-jobs') });
  };
  const retry = useMutation({
    mutationFn: (job: { queue: string; id: string }) => api.post<unknown>(`/admin/queues/${encodeURIComponent(job.queue)}/jobs/${encodeURIComponent(job.id)}/retry`),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (job: { queue: string; id: string }) => api.delete(`/admin/queues/${encodeURIComponent(job.queue)}/jobs/${encodeURIComponent(job.id)}`),
    onSuccess: invalidate,
  });
  return { retry, remove, invalidate };
}

/** Expandable job details: payload, failure reason and stack trace. */
export function JobDetails({ job }: { job: QueueJobDto }) {
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Created</dt>
          <dd>{formatDateTime(job.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Started</dt>
          <dd>{formatDateTime(job.processedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Finished</dt>
          <dd>{formatDateTime(job.finishedAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Attempts</dt>
          <dd className="tabular-nums">{job.attemptsMade}</dd>
        </div>
        {job.processingJobId ? (
          <div className="col-span-2 sm:col-span-4">
            <dt className="text-muted-foreground">Processing job</dt>
            <dd className="flex items-center gap-1 font-mono">
              <span className="break-all">{job.processingJobId}</span>
              <CopyButton value={job.processingJobId} variant="ghost" size="icon-xs" />
            </dd>
          </div>
        ) : null}
      </dl>
      {job.failedReason ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Failure reason</p>
          <p className="whitespace-pre-wrap break-words rounded-md border border-destructive/30 bg-destructive/5 p-2 font-mono text-xs text-destructive">
            {job.failedReason}
          </p>
        </div>
      ) : null}
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">Data</p>
        <JsonView value={job.data} className="max-h-64" />
      </div>
      {job.stacktrace.length ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Stack trace{job.stacktrace.length > 1 ? `s (${job.stacktrace.length} attempts)` : ''}</p>
          <CodeBlock code={job.stacktrace.join('\n\n')} className="max-h-72 overflow-auto" />
        </div>
      ) : null}
    </div>
  );
}

export function QueueJobsSheet({ queue, onOpenChange }: { queue: QueueSummary | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={queue !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-2xl">{queue ? <QueueJobsBody key={queue.name} queue={queue} /> : null}</SheetContent>
    </Sheet>
  );
}

function QueueJobsBody({ queue }: { queue: QueueSummary }) {
  const [state, setState] = useState<QueueJobState>(queue.counts.failed > 0 ? 'failed' : 'waiting');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<QueueJobDto | null>(null);
  const { retry, remove } = useQueueJobActions();

  const jobs = useQuery({
    queryKey: qk.admin.section('queue-jobs', { queue: queue.name, state, page, pageSize }),
    queryFn: ({ signal }) =>
      api.get<Paginated<QueueJobDto>>(`/admin/queues/${encodeURIComponent(queue.name)}/jobs`, { query: { state, page, pageSize }, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 5_000,
  });

  const onRetry = async (job: QueueJobDto) => {
    try {
      await retry.mutateAsync({ queue: job.queue, id: job.id });
      toast.success(`Job ${job.id} queued for retry`);
    } catch (err) {
      toastError(err);
    }
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          Queue <span className="font-mono">{queue.name}</span>
          {queue.paused ? <Badge variant="warning">Paused</Badge> : null}
        </SheetTitle>
        <SheetDescription>Jobs held in Redis for this queue. Refreshes every 5 seconds.</SheetDescription>
      </SheetHeader>
      <div className="space-y-3 px-4 pb-4">
        <Tabs
          value={state}
          onValueChange={(v) => {
            setState(v as QueueJobState);
            setPage(1);
            setExpanded(null);
          }}
        >
          <TabsList className="w-full">
            {JOB_STATES.map((s) => (
              <TabsTrigger key={s} value={s} className="gap-1 capitalize">
                {s}
                <span className="text-[11px] tabular-nums text-muted-foreground">{formatCompact(queue.counts[s])}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {jobs.isError && !jobs.data ? (
          <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />
        ) : !jobs.data ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : jobs.data.items.length === 0 ? (
          <EmptyState icon={Inbox} title={`No ${state} jobs`} description="Completed and failed jobs are trimmed automatically after their retention period." />
        ) : (
          <>
            <ul className="divide-y rounded-lg border">
              {jobs.data.items.map((job) => {
                const open = expanded === job.id;
                return (
                  <li key={job.id} className="p-3">
                    <div className="flex items-start gap-2">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-expanded={open}
                        aria-label={open ? 'Hide details' : 'Show details'}
                        onClick={() => setExpanded(open ? null : job.id)}
                      >
                        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      </Button>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{job.name}</span>
                          <JobStateBadge state={job.state} />
                          <span className="font-mono text-xs text-muted-foreground">#{job.id}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Created {formatRelative(job.createdAt)}
                          {job.finishedAt ? ` · finished ${formatRelative(job.finishedAt)}` : ''}
                          {job.attemptsMade ? ` · ${job.attemptsMade} attempt${job.attemptsMade === 1 ? '' : 's'}` : ''}
                        </p>
                        {job.state === 'active' && job.progress > 0 ? <Progress value={job.progress} className="h-1.5" aria-label="Job progress" /> : null}
                        {job.failedReason && !open ? <p className="line-clamp-2 font-mono text-xs text-destructive">{job.failedReason}</p> : null}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        {job.state === 'failed' ? (
                          <Button variant="outline" size="sm" onClick={() => void onRetry(job)} disabled={retry.isPending && retry.variables?.id === job.id}>
                            <RotateCw className="size-3.5" /> Retry
                          </Button>
                        ) : null}
                        {job.state !== 'active' ? (
                          <Button variant="ghost" size="icon-sm" aria-label={`Remove job ${job.id}`} onClick={() => setRemoveTarget(job)}>
                            <Trash2 className="size-4" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    {open ? (
                      <div className="mt-3 pl-9">
                        <JobDetails job={job} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <PaginationBar
              page={jobs.data.page}
              pageSize={jobs.data.pageSize}
              total={jobs.data.total}
              totalPages={jobs.data.totalPages}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
            />
          </>
        )}
      </div>
      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
        title={`Remove job ${removeTarget?.id ?? ''}?`}
        description="The job is deleted from the queue and will not run (again). The linked processing job, if any, keeps its last status."
        confirmLabel="Remove job"
        onConfirm={async () => {
          if (!removeTarget) return;
          try {
            await remove.mutateAsync({ queue: removeTarget.queue, id: removeTarget.id });
            toast.success(`Job ${removeTarget.id} removed`);
          } catch (err) {
            toastError(err);
            throw err;
          }
        }}
      />
    </>
  );
}
