'use client';

import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, RefreshCw, RotateCw, Trash2 } from 'lucide-react';
import { QUEUE_NAMES, type Paginated } from '@cloudmedia/shared';
import type { QueueJobDto, QueueSummary } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { errorMessage, toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { TableCard, TableSkeletonRows, Toolbar, useUrlState } from './admin-shared';
import { JobDetails, useQueueJobActions } from './queue-jobs-sheet';

/** Failed jobs fetched per queue (newest first). */
const PER_QUEUE = 100;

const keyOf = (job: { queue: string; id: string }) => `${job.queue}:${job.id}`;

interface BulkProgress {
  action: 'retry' | 'remove';
  done: number;
  total: number;
  failed: number;
}

export function AdminFailedJobs() {
  const url = useUrlState();
  const queueFilter = url.get('queue', 'all');

  const summaries = useQuery({
    queryKey: qk.admin.section('queues'),
    queryFn: ({ signal }) => api.get<QueueSummary[]>('/admin/queues', { signal }),
    refetchInterval: 30_000,
  });
  const queueNames = useMemo(() => {
    const names = new Set<string>(QUEUE_NAMES);
    for (const q of summaries.data ?? []) names.add(q.name);
    return Array.from(names).sort();
  }, [summaries.data]);

  const results = useQueries({
    queries: queueNames.map((name) => ({
      queryKey: qk.admin.section('failed-jobs', { queue: name }),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<Paginated<QueueJobDto>>(`/admin/queues/${encodeURIComponent(name)}/jobs`, { query: { state: 'failed', page: 1, pageSize: PER_QUEUE }, signal }),
      refetchInterval: 30_000,
    })),
  });

  const loading = results.some((r) => r.isLoading);
  const errored = queueNames.map((name, i) => ({ name, result: results[i] })).filter((x) => x.result?.isError);
  const truncated = queueNames
    .map((name, i) => ({ name, data: results[i]?.data }))
    .filter((x): x is { name: string; data: Paginated<QueueJobDto> } => Boolean(x.data && x.data.total > x.data.items.length));

  const allJobs: QueueJobDto[] = [];
  for (const r of results) if (r.data) allJobs.push(...r.data.items);
  allJobs.sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));

  const jobs = queueFilter === 'all' ? allJobs : allJobs.filter((j) => j.queue === queueFilter);
  const countsByQueue = allJobs.reduce<Record<string, number>>((acc, j) => {
    acc[j.queue] = (acc[j.queue] ?? 0) + 1;
    return acc;
  }, {});

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<QueueJobDto | null>(null);
  const [confirm, setConfirm] = useState<{ action: 'retry' | 'remove'; jobs: QueueJobDto[] } | null>(null);
  const [progress, setProgress] = useState<BulkProgress | null>(null);
  const { retry, remove, invalidate } = useQueueJobActions();

  const visibleKeys = jobs.map(keyOf);
  const selectedVisible = visibleKeys.filter((k) => selected.has(k));
  const allChecked = visibleKeys.length > 0 && selectedVisible.length === visibleKeys.length;
  const headerState = allChecked ? true : selectedVisible.length > 0 ? 'indeterminate' : false;
  const selectedJobs = jobs.filter((j) => selected.has(keyOf(j)));

  const runBulk = async (action: 'retry' | 'remove', targets: QueueJobDto[]) => {
    const state: BulkProgress = { action, done: 0, total: targets.length, failed: 0 };
    setProgress({ ...state });
    const errors: string[] = [];
    for (const job of targets) {
      try {
        if (action === 'retry') await api.post<unknown>(`/admin/queues/${encodeURIComponent(job.queue)}/jobs/${encodeURIComponent(job.id)}/retry`);
        else await api.delete(`/admin/queues/${encodeURIComponent(job.queue)}/jobs/${encodeURIComponent(job.id)}`);
      } catch (err) {
        state.failed += 1;
        errors.push(`${job.queue} #${job.id}: ${errorMessage(err)}`);
      }
      state.done += 1;
      setProgress({ ...state });
    }
    invalidate();
    setSelected(new Set());
    const ok = state.total - state.failed;
    const verb = action === 'retry' ? 'queued for retry' : 'removed';
    if (state.failed === 0) toast.success(`${formatNumber(ok)} job${ok === 1 ? '' : 's'} ${verb}`);
    else toast.error(`${formatNumber(ok)} ${verb}, ${formatNumber(state.failed)} failed`, { description: errors.slice(0, 3).join('\n') });
    setTimeout(() => setProgress(null), 1500);
  };

  const single = async (action: 'retry' | 'remove', job: QueueJobDto) => {
    try {
      if (action === 'retry') await retry.mutateAsync({ queue: job.queue, id: job.id });
      else await remove.mutateAsync({ queue: job.queue, id: job.id });
      toast.success(action === 'retry' ? `Job ${job.id} queued for retry` : `Job ${job.id} removed`);
      setDetail(null);
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const busy = progress !== null && progress.done < progress.total;

  return (
    <div>
      <PageHeader
        title="Failed jobs"
        description={`Failed background jobs across all queues (latest ${PER_QUEUE} per queue). Retry after fixing the cause, or remove jobs that should not run again.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => results.forEach((r) => void r.refetch())} disabled={results.some((r) => r.isFetching)}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        }
      />

      {errored.length > 0 && errored.length === queueNames.length ? (
        <ErrorState error={errored[0]?.result?.error} onRetry={() => errored.forEach((e) => void e.result?.refetch())} />
      ) : (
        <>
          {errored.length > 0 ? (
            <Alert variant="warning" className="mb-4">
              <AlertTriangle />
              <AlertTitle>Some queues could not be loaded</AlertTitle>
              <AlertDescription>
                <p>
                  {errored.map((e) => `${e.name} (${errorMessage(e.result?.error)})`).join(', ')}{' '}
                  <button type="button" className="font-medium text-primary hover:underline" onClick={() => errored.forEach((e) => void e.result?.refetch())}>
                    Retry
                  </button>
                </p>
              </AlertDescription>
            </Alert>
          ) : null}
          {truncated.length > 0 ? (
            <Alert variant="info" className="mb-4">
              <AlertDescription>
                <p>
                  Showing the latest {PER_QUEUE} failed jobs of{' '}
                  {truncated.map((t) => `${t.name} (${formatNumber(t.data.total)} total)`).join(', ')}. Use Workers &amp; queues to page through the rest.
                </p>
              </AlertDescription>
            </Alert>
          ) : null}

          <Toolbar>
            <Select value={queueFilter} onValueChange={(v) => url.set({ queue: v === 'all' ? null : v })}>
              <SelectTrigger size="sm" className="w-full sm:w-52" aria-label="Queue">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All queues ({formatNumber(allJobs.length)})</SelectItem>
                {queueNames.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name} ({formatNumber(countsByQueue[name] ?? 0)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              {selectedJobs.length > 0 ? <span className="text-sm text-muted-foreground">{formatNumber(selectedJobs.length)} selected</span> : null}
              <Button size="sm" variant="outline" disabled={selectedJobs.length === 0 || busy} onClick={() => setConfirm({ action: 'retry', jobs: selectedJobs })}>
                <RotateCw className="size-3.5" /> Retry selected
              </Button>
              <Button size="sm" variant="outline" disabled={selectedJobs.length === 0 || busy} onClick={() => setConfirm({ action: 'remove', jobs: selectedJobs })}>
                <Trash2 className="size-3.5" /> Remove selected
              </Button>
            </div>
          </Toolbar>

          {progress ? (
            <div className="mb-3 space-y-1 rounded-md border bg-muted/30 p-3" aria-live="polite">
              <div className="flex justify-between text-sm">
                <span>
                  {progress.action === 'retry' ? 'Retrying' : 'Removing'} {formatNumber(progress.done)} of {formatNumber(progress.total)}
                </span>
                {progress.failed ? <span className="text-destructive">{formatNumber(progress.failed)} failed</span> : null}
              </div>
              <Progress value={(progress.done / Math.max(1, progress.total)) * 100} aria-label="Bulk action progress" />
            </div>
          ) : null}

          {!loading && jobs.length === 0 && errored.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={queueFilter === 'all' ? 'No failed jobs' : `No failed jobs in ${queueFilter}`}
              description="Everything processed successfully (or failed jobs were already cleaned up)."
            />
          ) : (
            <TableCard>
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={headerState}
                        aria-label="Select all visible jobs"
                        disabled={jobs.length === 0}
                        onCheckedChange={(v) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            for (const k of visibleKeys) {
                              if (v === true) next.add(k);
                              else next.delete(k);
                            }
                            return next;
                          })
                        }
                      />
                    </TableHead>
                    <TableHead>Queue</TableHead>
                    <TableHead>Job</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead className="text-right">Attempts</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Failed</TableHead>
                    <TableHead className="w-24">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading && jobs.length === 0 ? (
                    <TableSkeletonRows cols={8} />
                  ) : (
                    jobs.map((job) => {
                      const key = keyOf(job);
                      return (
                        <TableRow key={key} data-state={selected.has(key) ? 'selected' : undefined}>
                          <TableCell>
                            <Checkbox
                              checked={selected.has(key)}
                              aria-label={`Select job ${job.id}`}
                              onCheckedChange={(v) =>
                                setSelected((prev) => {
                                  const next = new Set(prev);
                                  if (v === true) next.add(key);
                                  else next.delete(key);
                                  return next;
                                })
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono">
                              {job.queue}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <button type="button" className="text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setDetail(job)}>
                              <span className="block font-medium">{job.name}</span>
                              <span className="block font-mono text-xs text-muted-foreground">#{job.id}</span>
                            </button>
                          </TableCell>
                          <TableCell className="max-w-[22rem]">
                            <p className="truncate font-mono text-xs text-destructive" title={job.failedReason ?? undefined}>
                              {job.failedReason ?? '—'}
                            </p>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{job.attemptsMade}</TableCell>
                          <TableCell className="text-muted-foreground" title={formatDateTime(job.createdAt)}>
                            {formatRelative(job.createdAt)}
                          </TableCell>
                          <TableCell title={formatDateTime(job.finishedAt)}>{formatRelative(job.finishedAt)}</TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="icon-sm" aria-label={`Retry job ${job.id}`} disabled={busy} onClick={() => void single('retry', job).catch(() => undefined)}>
                                <RotateCw className="size-4" />
                              </Button>
                              <Button variant="ghost" size="icon-sm" aria-label={`Remove job ${job.id}`} disabled={busy} onClick={() => setConfirm({ action: 'remove', jobs: [job] })}>
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </>
      )}

      <Sheet open={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-2xl">
          {detail ? (
            <>
              <SheetHeader>
                <SheetTitle className="flex flex-wrap items-center gap-2">
                  {detail.name} <Badge variant="outline" className="font-mono">{detail.queue}</Badge>
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">Job #{detail.id}</SheetDescription>
              </SheetHeader>
              <div className="px-4">
                <JobDetails job={detail} />
              </div>
              <SheetFooter className="flex-row justify-end border-t">
                <Button variant="outline" onClick={() => setConfirm({ action: 'remove', jobs: [detail] })}>
                  <Trash2 className="size-4" /> Remove
                </Button>
                <Button onClick={() => void single('retry', detail).catch(() => undefined)} loading={retry.isPending}>
                  <RotateCw className="size-4" /> Retry
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={
          confirm
            ? confirm.jobs.length === 1
              ? `${confirm.action === 'retry' ? 'Retry' : 'Remove'} job ${confirm.jobs[0]?.id}?`
              : `${confirm.action === 'retry' ? 'Retry' : 'Remove'} ${formatNumber(confirm.jobs.length)} jobs?`
            : ''
        }
        description={
          confirm?.action === 'remove'
            ? 'Removed jobs are deleted from their queue and will not run again. Linked processing jobs keep their failed status.'
            : 'The jobs are moved back to waiting and processed again by the workers.'
        }
        confirmLabel={confirm?.action === 'remove' ? 'Remove' : 'Retry'}
        destructive={confirm?.action === 'remove'}
        onConfirm={async () => {
          if (!confirm) return;
          if (confirm.jobs.length === 1 && confirm.jobs[0]) {
            await single(confirm.action, confirm.jobs[0]);
            return;
          }
          const targets = confirm.jobs;
          setConfirm(null);
          void runBulk(confirm.action, targets);
        }}
      />
    </div>
  );
}
