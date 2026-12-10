'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Cpu, Layers, Pause, Play, Server } from 'lucide-react';
import type { QueueSummary, WorkerDto } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatDateTime, formatNumber, formatPercent, formatRelative } from '@/lib/utils';
import { TableCard, TableSkeletonRows } from './admin-shared';
import { QueueJobsSheet } from './queue-jobs-sheet';

const COUNT_LABELS: Array<{ key: keyof QueueSummary['counts']; label: string; tone?: string }> = [
  { key: 'waiting', label: 'Waiting' },
  { key: 'active', label: 'Active', tone: 'text-info' },
  { key: 'delayed', label: 'Delayed' },
  { key: 'failed', label: 'Failed', tone: 'text-destructive' },
  { key: 'completed', label: 'Completed' },
  { key: 'paused', label: 'Paused' },
];

const WORKER_STATUS: Record<WorkerDto['status'], 'success' | 'warning' | 'muted'> = { online: 'success', stale: 'warning', offline: 'muted' };

export function AdminQueues() {
  const queryClient = useQueryClient();
  const queues = useQuery({
    queryKey: qk.admin.section('queues'),
    queryFn: ({ signal }) => api.get<QueueSummary[]>('/admin/queues', { signal }),
    refetchInterval: 5_000,
  });
  const workers = useQuery({
    queryKey: qk.admin.section('workers'),
    queryFn: ({ signal }) => api.get<WorkerDto[]>('/admin/workers', { signal }),
    refetchInterval: 5_000,
  });

  const [openQueue, setOpenQueue] = useState<string | null>(null);
  const [pauseTarget, setPauseTarget] = useState<QueueSummary | null>(null);
  const selectedQueue = openQueue ? (queues.data?.find((q) => q.name === openQueue) ?? null) : null;

  const toggle = useMutation({
    mutationFn: ({ name, action }: { name: string; action: 'pause' | 'resume' }) =>
      api.post<QueueSummary>(`/admin/queues/${encodeURIComponent(name)}/${action}`),
    onSuccess: (summary, vars) => {
      queryClient.setQueryData<QueueSummary[]>(qk.admin.section('queues'), (prev) => prev?.map((q) => (q.name === summary.name ? summary : q)));
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('queues') });
      toast.success(vars.action === 'pause' ? `Queue ${vars.name} paused` : `Queue ${vars.name} resumed`);
    },
    onError: (err) => toastError(err),
  });

  return (
    <div className="space-y-8">
      <PageHeader title="Workers & queues" description="Background processing throughput. Counts refresh every 5 seconds." />

      <section aria-labelledby="queues-heading" className="space-y-3">
        <h2 id="queues-heading" className="flex items-center gap-2 text-base font-semibold">
          <Layers className="size-4 text-muted-foreground" aria-hidden /> Queues
        </h2>
        {queues.isError && !queues.data ? (
          <ErrorState error={queues.error} onRetry={() => void queues.refetch()} />
        ) : !queues.data ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-44" />
            ))}
          </div>
        ) : queues.data.length === 0 ? (
          <EmptyState icon={Layers} title="No queues reported" description="Queues appear once the API has connected to Redis." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {queues.data.map((q) => (
              <Card key={q.name} className={cn('gap-4 py-4', q.paused && 'border-warning/50')}>
                <CardHeader className="px-4">
                  <CardTitle className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      className="font-mono text-base hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => setOpenQueue(q.name)}
                    >
                      {q.name}
                    </button>
                    {q.paused ? <Badge variant="warning">Paused</Badge> : q.workers === 0 ? <Badge variant="destructive">No workers</Badge> : <Badge variant="success">Running</Badge>}
                  </CardTitle>
                  <CardDescription>
                    {q.workers} worker{q.workers === 1 ? '' : 's'}
                    {q.concurrency !== null ? ` · concurrency ${q.concurrency}` : ''}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 px-4">
                  <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
                    {COUNT_LABELS.map(({ key, label, tone }) => (
                      <div key={key}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className={cn('text-lg font-semibold tabular-nums', q.counts[key] > 0 && tone)}>{formatNumber(q.counts[key])}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => setOpenQueue(q.name)}>
                      View jobs
                    </Button>
                    {q.paused ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={toggle.isPending && toggle.variables?.name === q.name}
                        onClick={() => toggle.mutate({ name: q.name, action: 'resume' })}
                      >
                        <Play className="size-3.5" /> Resume
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setPauseTarget(q)}>
                        <Pause className="size-3.5" /> Pause
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="workers-heading" className="space-y-3">
        <h2 id="workers-heading" className="flex items-center gap-2 text-base font-semibold">
          <Server className="size-4 text-muted-foreground" aria-hidden /> Workers
        </h2>
        {workers.isError && !workers.data ? (
          <ErrorState error={workers.error} onRetry={() => void workers.refetch()} />
        ) : workers.data && workers.data.length === 0 ? (
          <EmptyState
            icon={Cpu}
            title="No worker heartbeats"
            description="No worker process has reported in. Start the worker service — jobs wait in their queues until one connects."
          />
        ) : (
          <TableCard>
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead>Worker</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Queues (concurrency)</TableHead>
                  <TableHead className="text-right">Active</TableHead>
                  <TableHead className="text-right">Processed</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead className="text-right">CPU</TableHead>
                  <TableHead className="text-right">Memory</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead>Heartbeat</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!workers.data ? (
                  <TableSkeletonRows cols={10} rows={3} />
                ) : (
                  workers.data.map((w) => (
                    <TableRow key={w.id}>
                      <TableCell>
                        <p className="font-medium">{w.hostname}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          pid {w.pid} · v{w.version}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Badge variant={WORKER_STATUS[w.status] ?? 'outline'} className="capitalize">
                          {w.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex min-w-48 flex-wrap gap-1">
                          {w.queues.map((name) => (
                            <Badge key={name} variant="outline" className="font-mono">
                              {name}
                              {w.concurrency[name] !== undefined ? <span className="text-muted-foreground">×{w.concurrency[name]}</span> : null}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(w.activeJobs)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(w.processedJobs)}</TableCell>
                      <TableCell className={cn('text-right tabular-nums', w.failedJobs > 0 && 'text-destructive')}>{formatNumber(w.failedJobs)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatPercent(w.cpuPercent)}</TableCell>
                      <TableCell className="text-right tabular-nums">{w.memoryRssBytes !== null ? formatBytes(w.memoryRssBytes) : '—'}</TableCell>
                      <TableCell className="text-muted-foreground" title={formatDateTime(w.startedAt)}>
                        {formatRelative(w.startedAt)}
                      </TableCell>
                      <TableCell className={cn(w.status !== 'online' && 'text-warning')} title={formatDateTime(w.lastHeartbeatAt)}>
                        {formatRelative(w.lastHeartbeatAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
        )}
      </section>

      <QueueJobsSheet queue={selectedQueue} onOpenChange={(open) => !open && setOpenQueue(null)} />
      <ConfirmDialog
        open={pauseTarget !== null}
        onOpenChange={(open) => !open && setPauseTarget(null)}
        title={`Pause queue ${pauseTarget?.name ?? ''}?`}
        description="Workers finish the jobs they are running but take no new ones. New jobs keep accumulating as waiting until the queue is resumed — uploads that depend on it stay in processing."
        confirmLabel="Pause queue"
        onConfirm={async () => {
          if (pauseTarget) await toggle.mutateAsync({ name: pauseTarget.name, action: 'pause' });
        }}
      />
    </div>
  );
}
