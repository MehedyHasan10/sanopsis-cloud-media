'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Ban, Cpu, FilterX, PanelRightOpen, RotateCcw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_PAGE_SIZE, JOB_TYPES, PAGE_SIZES, type JobDto, type JobStatus } from '@cloudmedia/shared';
import { JobStatusBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { RequireProject } from '@/components/common/require-project';
import { readPositiveInt, useUrlState } from '@/components/analytics/use-url-state';
import { JobDetailsSheet, canCancel, canRetry } from '@/components/jobs/job-details-sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import type { JobList } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatMs, formatNumber, formatRelative } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const STATUSES: ReadonlyArray<{ value: JobStatus; label: string }> = [
  { value: 'QUEUED', label: 'Queued' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const ALL_TYPES: readonly string[] = Object.values(JOB_TYPES).flat();
const REFRESH_MS = 5_000;

const isInFlight = (job: JobDto) => job.status === 'QUEUED' || job.status === 'ACTIVE';

function parseStatus(value: string | null): JobStatus | null {
  return STATUSES.some((s) => s.value === value) ? (value as JobStatus) : null;
}

function When({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <time dateTime={value} title={formatDateTime(value)} className="whitespace-nowrap">
      {formatRelative(value)}
    </time>
  );
}

function JobsTableSkeleton() {
  return (
    <div className="space-y-2 rounded-md border p-3">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

function JobsList({ projectId }: { projectId: string }) {
  const ws = useWorkspace();
  const canManage = ws.can('jobs:manage');
  const queryClient = useQueryClient();
  const { params, set } = useUrlState();

  const status = parseStatus(params.get('status'));
  const typeParam = params.get('type');
  const type = typeParam && ALL_TYPES.includes(typeParam) ? typeParam : null;
  const assetId = params.get('assetId')?.trim() || null;
  const page = readPositiveInt(params.get('page'), 1);
  const sizeParam = readPositiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const pageSize = (PAGE_SIZES as readonly number[]).includes(sizeParam) ? sizeParam : DEFAULT_PAGE_SIZE;

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [assetInput, setAssetInput] = useState(assetId ?? '');
  const assetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (assetTimer.current) clearTimeout(assetTimer.current);
    },
    [],
  );

  const onAssetInput = (value: string) => {
    setAssetInput(value);
    if (assetTimer.current) clearTimeout(assetTimer.current);
    assetTimer.current = setTimeout(() => set({ assetId: value.trim() || null, page: null }), 400);
  };

  const filters = { projectId, type, assetId };
  const listParams = { ...filters, status, page, pageSize };

  const jobs = useQuery({
    queryKey: qk.jobs.list(projectId, listParams),
    queryFn: ({ signal }) => api.get<JobList>('/jobs', { query: listParams, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (autoRefresh || (query.state.data?.items.some(isInFlight) ?? false) ? REFRESH_MS : false),
  });

  const counts = useQueries({
    queries: STATUSES.map((s) => {
      const countParams = { ...filters, status: s.value, page: 1, pageSize: 1 };
      return {
        queryKey: qk.jobs.list(projectId, { ...countParams, count: true }),
        queryFn: ({ signal }: { signal: AbortSignal }) => api.get<JobList>('/jobs', { query: countParams, signal }),
        placeholderData: keepPreviousData,
        refetchInterval: autoRefresh ? REFRESH_MS * 2 : (false as const),
      };
    }),
  });
  const countFor = (s: JobStatus) => counts[STATUSES.findIndex((x) => x.value === s)]?.data?.total;
  const countsReady = counts.every((c) => c.data !== undefined);
  const allCount = countsReady ? counts.reduce((sum, c) => sum + (c.data?.total ?? 0), 0) : undefined;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.jobs.all(projectId) });

  const retry = useMutation({
    mutationFn: (id: string) => api.post<JobDto>(`/jobs/${id}/retry`, undefined, { projectId }),
    onSuccess: () => {
      toast.success('Job queued for retry');
      void invalidate();
    },
    onError: (err) => toastError(err, 'Could not retry the job'),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.post<JobDto>(`/jobs/${id}/cancel`, undefined, { projectId }),
    onSuccess: () => {
      toast.success('Job cancelled');
      void invalidate();
    },
    onError: (err) => toastError(err, 'Could not cancel the job'),
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<JobDto | null>(null);
  const [cancelTarget, setCancelTarget] = useState<JobDto | null>(null);
  const selected = (selectedId && jobs.data?.items.find((j) => j.id === selectedId)) || selectedSnapshot;

  const openDetails = (job: JobDto) => {
    setSelectedSnapshot(job);
    setSelectedId(job.id);
  };

  const hasFilters = status !== null || type !== null || assetId !== null;
  const clearFilters = () => {
    setAssetInput('');
    if (assetTimer.current) clearTimeout(assetTimer.current);
    set({ status: null, type: null, assetId: null, page: null });
  };

  const items = jobs.data?.items ?? [];
  const inFlight = items.some(isInFlight);

  return (
    <div className="space-y-4">
      {/* Status chips double as the status filter. */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        <Button
          variant={status === null ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={status === null}
          onClick={() => set({ status: null, page: null })}
        >
          All
          <Badge variant="outline" className="tabular-nums">
            {allCount === undefined ? '…' : formatNumber(allCount)}
          </Badge>
        </Button>
        {STATUSES.map((s) => {
          const n = countFor(s.value);
          return (
            <Button
              key={s.value}
              variant={status === s.value ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={status === s.value}
              onClick={() => set({ status: status === s.value ? null : s.value, page: null })}
            >
              {s.label}
              <Badge
                variant={s.value === 'FAILED' && n ? 'destructive' : s.value === 'ACTIVE' && n ? 'info' : 'outline'}
                className="tabular-nums"
              >
                {n === undefined ? '…' : formatNumber(n)}
              </Badge>
            </Button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative md:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={assetInput}
            onChange={(e) => onAssetInput(e.target.value)}
            placeholder="Filter by asset ID"
            aria-label="Filter by asset ID"
            className="h-8 pl-8 font-mono text-xs"
            spellCheck={false}
          />
        </div>
        <Select value={type ?? 'all'} onValueChange={(v) => set({ type: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full md:w-56" aria-label="Filter by job type">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {Object.entries(JOB_TYPES).map(([queue, types]) => (
              <SelectGroup key={queue}>
                <SelectLabel className="capitalize">{queue}</SelectLabel>
                {types.map((t) => (
                  <SelectItem key={t} value={t} className="font-mono text-xs">
                    {t}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {hasFilters ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <FilterX className="size-4" /> Clear filters
          </Button>
        ) : null}
        <div className="flex items-center gap-3 md:ml-auto">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums" aria-live="off">
            {jobs.isFetching ? <Spinner className="size-3.5" /> : null}
            {jobs.dataUpdatedAt ? `Updated ${format(jobs.dataUpdatedAt, 'HH:mm:ss')}` : null}
          </span>
          <div className="flex items-center gap-2">
            <Switch id="jobs-auto-refresh" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
            <Label htmlFor="jobs-auto-refresh" className="text-sm font-normal">
              Auto-refresh
            </Label>
          </div>
        </div>
      </div>
      {!autoRefresh && inFlight ? (
        <p className="text-xs text-muted-foreground">Jobs in progress keep refreshing every 5 seconds until they finish.</p>
      ) : null}

      {jobs.isPending ? (
        <JobsTableSkeleton />
      ) : jobs.isError && !jobs.data ? (
        <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} title="Could not load jobs" />
      ) : items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={FilterX}
            title="No jobs match these filters"
            description="Try another status or job type, or clear the asset filter."
            action={
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Cpu}
            title="No processing jobs yet"
            description="Jobs are created when assets are uploaded, scanned, transcoded, converted or analyzed. They will show up here with their progress."
            action={
              <Button asChild variant="outline">
                <Link href="/media">Open media library</Link>
              </Button>
            }
          />
        )
      ) : (
        <div className={cn('rounded-md border transition-opacity', jobs.isPlaceholderData && jobs.isFetching && 'opacity-60')}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="min-w-28">Progress</TableHead>
                <TableHead>Asset</TableHead>
                <TableHead className="text-right">Attempts</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Started</TableHead>
                <TableHead className="text-right">Duration</TableHead>
                <TableHead>Error</TableHead>
                <TableHead className="w-0">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((job) => (
                <TableRow key={job.id} className="cursor-pointer" onClick={() => openDetails(job)}>
                  <TableCell>
                    <button
                      type="button"
                      className="rounded-sm text-left font-mono text-xs font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetails(job);
                      }}
                    >
                      {job.type}
                    </button>
                    <span className="block font-mono text-[11px] text-muted-foreground">{job.queue}</span>
                  </TableCell>
                  <TableCell>
                    <JobStatusBadge status={job.status} />
                  </TableCell>
                  <TableCell>
                    {job.status === 'ACTIVE' ? (
                      <div className="flex items-center gap-2">
                        <Progress value={job.progress} className="h-1.5 w-20" aria-label={`${job.type} progress`} />
                        <span className="text-xs tabular-nums">{Math.round(job.progress)}%</span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground tabular-nums">{job.status === 'COMPLETED' ? '100%' : '—'}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {job.assetId ? (
                      <Link
                        href={`/media/${job.assetId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs text-primary hover:underline"
                        title={job.assetId}
                      >
                        {job.assetId.slice(0, 8)}…
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{job.attempts}</TableCell>
                  <TableCell className="text-sm">
                    <When value={job.createdAt} />
                  </TableCell>
                  <TableCell className="text-sm">
                    <When value={job.startedAt} />
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{formatMs(job.durationMs)}</TableCell>
                  <TableCell className="max-w-56">
                    {job.error ? (
                      <button
                        type="button"
                        className="block max-w-full truncate rounded-sm text-left text-xs text-destructive outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        title={job.error}
                        onClick={(e) => {
                          e.stopPropagation();
                          openDetails(job);
                        }}
                      >
                        {job.error}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      {canManage && canRetry(job) ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Retry ${job.type}`}
                          title="Retry"
                          loading={retry.isPending && retry.variables === job.id}
                          onClick={() => retry.mutate(job.id)}
                        >
                          {retry.isPending && retry.variables === job.id ? null : <RotateCcw className="size-4" />}
                        </Button>
                      ) : null}
                      {canManage && canCancel(job) ? (
                        <Button variant="ghost" size="icon-sm" aria-label={`Cancel ${job.type}`} title="Cancel" onClick={() => setCancelTarget(job)}>
                          <Ban className="size-4" />
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="icon-sm" aria-label={`Details of ${job.type}`} title="Details" onClick={() => openDetails(job)}>
                        <PanelRightOpen className="size-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {jobs.data && jobs.data.total > 0 ? (
        <PaginationBar
          page={jobs.data.page}
          pageSize={pageSize}
          total={jobs.data.total}
          totalPages={jobs.data.totalPages}
          onPageChange={(p) => set({ page: p === 1 ? null : p })}
          onPageSizeChange={(size) => set({ pageSize: size === DEFAULT_PAGE_SIZE ? null : size, page: null })}
          disabled={jobs.isFetching && jobs.isPlaceholderData}
        />
      ) : null}

      <JobDetailsSheet
        job={selected}
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        canManage={canManage}
        retrying={retry.isPending && retry.variables === selected?.id}
        onRetry={(job) => retry.mutate(job.id)}
        onCancel={(job) => setCancelTarget(job)}
      />

      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title="Cancel this job?"
        description={
          cancelTarget
            ? `The ${cancelTarget.type} job will be stopped${cancelTarget.status === 'ACTIVE' ? ' (work in progress is discarded)' : ''}. You can retry it later.`
            : undefined
        }
        confirmLabel="Cancel job"
        onConfirm={async () => {
          if (cancelTarget) await cancel.mutateAsync(cancelTarget.id);
        }}
      />
    </div>
  );
}

export function JobsView() {
  return (
    <div className="space-y-6">
      <PageHeader title="Processing jobs" description="Scanning, image, video, audio, document, AI and export jobs of the current project." className="mb-0" />
      <RequireProject permission="jobs:read">{({ projectId }) => <JobsList key={projectId} projectId={projectId} />}</RequireProject>
    </div>
  );
}
