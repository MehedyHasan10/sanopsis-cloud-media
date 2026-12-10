'use client';

import { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import type { AssetDto, JobDto, Paginated } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { JobStatusBadge } from '@/components/common/badges';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatMs, formatRelative } from '@/lib/utils';
import { AI_JOB_TYPES, AI_OPERATION_INFO, isTerminalStatus, jobOperations, type AiJobType } from './ai-operations';

const PAGE_SIZE = 10;

const TYPE_LABELS: Record<AiJobType, string> = {
  'ai.analyze': 'Analysis',
  'ai.remove_background': 'Background removal',
};

/** `GET /jobs?projectId&type=ai.analyze|ai.remove_background` with links to the assets. */
export function RecentAiJobs({ projectId, onOpen, openIds }: { projectId: string; onOpen: (job: JobDto) => void; openIds: ReadonlySet<string> }) {
  const [type, setType] = useState<AiJobType>('ai.analyze');
  const [page, setPage] = useState(1);
  const params = { type, page, pageSize: PAGE_SIZE };

  const query = useQuery({
    queryKey: qk.jobs.list(projectId, params),
    queryFn: ({ signal }) => api.get<Paginated<JobDto>>('/jobs', { query: { projectId, ...params }, projectId, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.items.some((j) => !isTerminalStatus(j.status)) ? 5000 : false),
  });

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="size-4 text-muted-foreground" aria-hidden />
          Recent AI jobs
        </CardTitle>
        <CardDescription>Jobs started in this project by anyone on the team.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Tabs
          value={type}
          onValueChange={(v) => {
            setType(v as AiJobType);
            setPage(1);
          }}
        >
          <TabsList className="w-full">
            {AI_JOB_TYPES.map((t) => (
              <TabsTrigger key={t} value={t}>
                {TYPE_LABELS[t]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {query.isPending ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
        ) : query.data.items.length === 0 ? (
          <EmptyState icon={History} title="No AI jobs yet" description="Jobs you run on this page appear here with their results." className="py-8" />
        ) : (
          <>
            <ul className="divide-y rounded-lg border" aria-busy={query.isPlaceholderData || undefined}>
              {query.data.items.map((job) => (
                <JobRow key={job.id} job={job} projectId={projectId} opened={openIds.has(job.id)} onOpen={() => onOpen(job)} />
              ))}
            </ul>
            {query.data.totalPages > 1 ? (
              <PaginationBar
                page={query.data.page}
                pageSize={query.data.pageSize}
                total={query.data.total}
                totalPages={query.data.totalPages}
                onPageChange={setPage}
                disabled={query.isFetching}
              />
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function JobRow({ job, projectId, opened, onOpen }: { job: JobDto; projectId: string; opened: boolean; onOpen: () => void }) {
  const assetQuery = useQuery({
    queryKey: qk.assets.detail(job.assetId ?? ''),
    queryFn: ({ signal }) => api.get<AssetDto>(`/assets/${job.assetId}`, { projectId, signal }),
    enabled: !!job.assetId,
    staleTime: 60_000,
    retry: false,
  });
  const asset = assetQuery.data;
  const operations = jobOperations(job.params);

  return (
    <li className="flex items-start gap-3 p-3">
      {asset ? (
        <AssetThumb asset={asset} className="size-10 shrink-0 rounded border" />
      ) : (
        <div className="size-10 shrink-0 rounded border bg-muted" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <JobStatusBadge status={job.status} />
          <span className="truncate text-xs text-muted-foreground">{formatRelative(job.createdAt)}</span>
        </div>
        {job.assetId ? (
          <Link href={`/media/${job.assetId}`} className="block truncate text-sm font-medium hover:underline">
            {asset?.filename ?? (assetQuery.isError ? 'Asset unavailable' : 'Loading asset…')}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">No asset</p>
        )}
        <p className="truncate text-xs text-muted-foreground">
          {operations.length ? operations.map((op) => AI_OPERATION_INFO[op].label).join(', ') : job.type}
          {job.durationMs !== null ? ` · ${formatMs(job.durationMs)}` : ''}
        </p>
        {job.status === 'FAILED' && job.error ? <p className="line-clamp-2 text-xs text-destructive">{job.error}</p> : null}
      </div>
      <Button size="sm" variant={opened ? 'secondary' : 'outline'} onClick={onOpen} disabled={opened} className="shrink-0">
        {opened ? 'Shown' : 'View'}
      </Button>
    </li>
  );
}
