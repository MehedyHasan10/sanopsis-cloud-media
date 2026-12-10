'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Lock, RefreshCw, ScrollText } from 'lucide-react';
import type { Paginated, ProjectDto } from '@cloudmedia/shared';
import { useApiKeys } from '@/components/api-keys/keys-tab';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { HttpStatusBadge } from '@/components/common/badges';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import type { ApiRequestLogDto } from '@/lib/api-contract-extensions';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatMs, formatRelative } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const PAGE_SIZES = [25, 50, 100, 200] as const;
const ALL = 'all';

export function RequestLogsTab({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const { can } = useWorkspace();
  const canRead = can('keys:read');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const apiKeyId = searchParams.get('key') ?? ALL;
  const statusParam = searchParams.get('status');
  const status = statusParam === 'success' || statusParam === 'error' ? statusParam : ALL;
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const sizeParam = Number(searchParams.get('size'));
  const pageSize = (PAGE_SIZES as readonly number[]).includes(sizeParam) ? sizeParam : PAGE_SIZES[0];
  const auto = searchParams.get('auto') === '1';

  const update = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '' || v === ALL) params.delete(k);
      else params.set(k, v);
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const keysQuery = useApiKeys(projectId, canRead);
  const keyNames = new Map((keysQuery.data ?? []).map((k) => [k.id, k.name]));

  const params = { apiKeyId: apiKeyId === ALL ? undefined : apiKeyId, status: status === ALL ? undefined : status, page, pageSize };
  const query = useQuery({
    queryKey: qk.keys.logs(projectId, params),
    queryFn: ({ signal }) => api.get<Paginated<ApiRequestLogDto>>('/keys/logs', { query: { projectId, ...params }, projectId, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: auto ? 10_000 : false,
    enabled: canRead,
  });

  if (!canRead) {
    return (
      <EmptyState icon={Lock} title="You can't view request logs" description={`Your role in ${project.name} does not include the “keys:read” permission.`} />
    );
  }

  const data = query.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex">
          <div className="space-y-1.5">
            <Label htmlFor="logs-key" className="text-xs text-muted-foreground">
              API key
            </Label>
            <Select value={apiKeyId} onValueChange={(v) => update({ key: v, page: null })}>
              <SelectTrigger id="logs-key" size="sm" className="w-full lg:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All keys &amp; sessions</SelectItem>
                {(keysQuery.data ?? []).map((k) => (
                  <SelectItem key={k.id} value={k.id}>
                    {k.name}
                    {k.revokedAt ? ' (revoked)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="logs-status" className="text-xs text-muted-foreground">
              Status
            </Label>
            <Select value={status} onValueChange={(v) => update({ status: v, page: null })}>
              <SelectTrigger id="logs-status" size="sm" className="w-full lg:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                <SelectItem value="success">Success (&lt; 400)</SelectItem>
                <SelectItem value="error">Errors (≥ 400)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Switch id="logs-auto" checked={auto} onCheckedChange={(on) => update({ auto: on ? '1' : null })} />
            <Label htmlFor="logs-auto" className="font-normal whitespace-nowrap">
              Auto-refresh (10 s)
            </Label>
          </div>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={cn('size-4', query.isFetching && 'animate-spin')} /> Refresh
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <Card className="gap-0 p-4">
          <div className="space-y-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        </Card>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No requests logged"
          description={
            apiKeyId !== ALL || status !== ALL
              ? 'No request matches the current filters.'
              : 'Requests authenticated with the API keys of this project appear here.'
          }
          action={
            apiKeyId !== ALL || status !== ALL ? (
              <Button variant="outline" onClick={() => update({ key: null, status: null, page: null })}>
                Clear filters
              </Button>
            ) : null
          }
        />
      ) : (
        <Card className={cn('gap-0 overflow-hidden p-0', query.isFetching && !query.isPending && 'opacity-80')}>
          <div className="max-h-[70vh] overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                <TableRow>
                  <TableHead className="pl-4">Time</TableHead>
                  <TableHead>Request</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead className="hidden md:table-cell">Caller</TableHead>
                  <TableHead className="hidden lg:table-cell">IP</TableHead>
                  <TableHead className="hidden xl:table-cell">User agent</TableHead>
                  <TableHead className="hidden sm:table-cell pr-4">Request ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="pl-4 text-xs whitespace-nowrap" title={formatDateTime(log.createdAt)}>
                      {formatRelative(log.createdAt)}
                    </TableCell>
                    <TableCell className="max-w-[22rem]">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="w-14 justify-center font-mono text-[10px]">
                          {log.method}
                        </Badge>
                        <span className="truncate font-mono text-xs" title={log.route}>
                          {log.route}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <HttpStatusBadge status={log.statusCode} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{formatMs(log.durationMs)}</TableCell>
                    <TableCell className="hidden text-xs md:table-cell">
                      {log.apiKeyId ? (
                        <span>{keyNames.get(log.apiKeyId) ?? <span className="font-mono text-muted-foreground">{log.apiKeyId.slice(0, 8)}…</span>}</span>
                      ) : log.userId ? (
                        <span className="text-muted-foreground">Dashboard session</span>
                      ) : (
                        <span className="text-muted-foreground">Anonymous</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs lg:table-cell">{log.ip ?? '—'}</TableCell>
                    <TableCell className="hidden max-w-[14rem] xl:table-cell">
                      {log.userAgent ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <p tabIndex={0} className="truncate text-xs text-muted-foreground">
                              {log.userAgent}
                            </p>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-sm wrap-break-word text-xs">{log.userAgent}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden pr-4 sm:table-cell">
                      {log.requestId ? (
                        <div className="flex items-center gap-1">
                          <code className="max-w-[8rem] truncate font-mono text-[11px] text-muted-foreground" title={log.requestId}>
                            {log.requestId}
                          </code>
                          <CopyButton value={log.requestId} variant="ghost" size="icon-xs" toastMessage="Request ID copied" />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="border-t px-4">
            <PaginationBar
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              totalPages={data.totalPages}
              onPageChange={(p) => update({ page: p === 1 ? null : String(p) })}
              onPageSizeChange={(s) => update({ size: s === PAGE_SIZES[0] ? null : String(s), page: null })}
              pageSizes={PAGE_SIZES}
              disabled={query.isFetching}
            />
          </div>
        </Card>
      )}
    </div>
  );
}
