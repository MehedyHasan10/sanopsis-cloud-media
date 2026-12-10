'use client';

import { Fragment, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, RefreshCw, ScrollText } from 'lucide-react';
import type { CursorPage, SystemLogEntry } from '@/lib/api-contract-extensions';
import { JsonView } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { SearchField, TableCard, TableSkeletonRows, Toolbar, useUrlState } from './admin-shared';

const LEVELS: Array<SystemLogEntry['level']> = ['fatal', 'error', 'warn', 'info', 'debug'];
const LEVEL_VARIANT: Record<SystemLogEntry['level'], 'destructive' | 'warning' | 'info' | 'muted'> = {
  fatal: 'destructive',
  error: 'destructive',
  warn: 'warning',
  info: 'info',
  debug: 'muted',
};

export function AdminSystemLogs() {
  const url = useUrlState();
  const level = url.get('level', 'all');
  const q = url.get('q');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const logs = useInfiniteQuery({
    queryKey: qk.admin.section('system-logs', { level, q }),
    queryFn: ({ pageParam, signal }) =>
      api.get<CursorPage<SystemLogEntry>>('/admin/logs/system', {
        query: { level: level === 'all' ? undefined : level, q, cursor: pageParam ?? undefined, limit: 100 },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: autoRefresh ? 10_000 : false,
  });

  const entries = logs.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <PageHeader
        title="System logs"
        description="Recent log records from every CloudMedia process (API, delivery, workers), newest first."
        actions={
          <Button variant="outline" size="sm" onClick={() => void logs.refetch()} disabled={logs.isFetching}>
            <RefreshCw className={cn('size-4', logs.isFetching && 'animate-spin')} /> Refresh
          </Button>
        }
      />

      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v })} placeholder="Search message, process or request ID…" label="Search logs" />
        <Select value={level} onValueChange={(v) => url.set({ level: v === 'all' ? null : v })}>
          <SelectTrigger size="sm" className="w-full sm:w-36" aria-label="Level">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All levels</SelectItem>
            {LEVELS.map((l) => (
              <SelectItem key={l} value={l} className="capitalize">
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 sm:ml-auto">
          <Switch id="logs-auto" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
          <Label htmlFor="logs-auto" className="font-normal">
            Auto-refresh (10 s)
          </Label>
        </div>
      </Toolbar>

      {logs.isError && !logs.data ? (
        <ErrorState error={logs.error} onRetry={() => void logs.refetch()} />
      ) : logs.data && entries.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No log records"
          description={q || level !== 'all' ? 'Nothing matches these filters.' : 'No records have been captured yet.'}
          action={
            q || level !== 'all' ? (
              <Button variant="outline" onClick={() => url.set({ q: null, level: null })}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <TableCard>
            <Table className="table-fixed min-w-[720px]">
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="w-8">
                    <span className="sr-only">Expand</span>
                  </TableHead>
                  <TableHead className="w-40">Time</TableHead>
                  <TableHead className="w-20">Level</TableHead>
                  <TableHead className="w-32">Process</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead className="w-40">Request ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!logs.data ? (
                  <TableSkeletonRows cols={6} rows={10} />
                ) : (
                  entries.map((entry) => {
                    const open = expanded === entry.id;
                    return (
                      <Fragment key={entry.id}>
                        <TableRow className={cn('cursor-pointer', open && 'bg-muted/40')} onClick={() => setExpanded(open ? null : entry.id)}>
                          <TableCell>
                            <button
                              type="button"
                              aria-expanded={open}
                              aria-label={open ? 'Collapse log record' : 'Expand log record'}
                              className="rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpanded(open ? null : entry.id);
                              }}
                            >
                              {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </button>
                          </TableCell>
                          <TableCell className="font-mono text-xs" title={formatRelative(entry.time)}>
                            {formatDateTime(entry.time)}
                          </TableCell>
                          <TableCell>
                            <Badge variant={LEVEL_VARIANT[entry.level] ?? 'outline'} className="uppercase">
                              {entry.level}
                            </Badge>
                          </TableCell>
                          <TableCell className="truncate font-mono text-xs">{entry.process}</TableCell>
                          <TableCell className={cn('truncate', entry.level === 'fatal' && 'font-medium text-destructive')} title={entry.message}>
                            {entry.message}
                          </TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            {entry.requestId ? (
                              <span className="flex items-center gap-1">
                                <span className="truncate font-mono text-xs">{entry.requestId}</span>
                                <CopyButton value={entry.requestId} variant="ghost" size="icon-xs" toastMessage="Request ID copied" />
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                        {open ? (
                          <TableRow className="bg-muted/20 hover:bg-muted/20">
                            <TableCell colSpan={6} className="whitespace-normal">
                              <div className="space-y-2 py-1">
                                <p className="whitespace-pre-wrap break-words text-sm">{entry.message}</p>
                                <JsonView value={entry.context} />
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableCard>
          <div className="flex flex-col items-center gap-2 py-4">
            <p className="text-xs text-muted-foreground">{formatNumber(entries.length)} records loaded</p>
            {logs.hasNextPage ? (
              <Button variant="outline" onClick={() => void logs.fetchNextPage()} loading={logs.isFetchingNextPage}>
                Load more
              </Button>
            ) : logs.data ? (
              <p className="text-xs text-muted-foreground">End of the retained log stream</p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
