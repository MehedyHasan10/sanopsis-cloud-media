'use client';

import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronRight, History, RefreshCw, XCircle } from 'lucide-react';
import type { Paginated, WebhookDeliveryDto, WebhookDto } from '@cloudmedia/shared';
import { JsonView } from '@/components/common/code-block';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { HttpStatusBadge } from '@/components/common/badges';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatMs, formatRelative } from '@/lib/utils';

/**
 * CONTRACT-EXTENSION: GET /webhooks/:id/deliveries?page&pageSize → Paginated<WebhookDeliveryDetail>
 * Items are WebhookDeliveryDto plus the signed JSON `payload` and the first bytes of the endpoint's
 * response (`responseSnippet`). Both are optional here so plain WebhookDeliveryDto items still render.
 */
export interface WebhookDeliveryDetail extends WebhookDeliveryDto {
  payload?: unknown;
  responseSnippet?: string | null;
}

/** The event id (`payload.id`) of a delivery, used to find the delivery of a queued test event. */
export function payloadEventId(payload: unknown): string | null {
  if (payload && typeof payload === 'object' && 'id' in payload && typeof payload.id === 'string') return payload.id;
  return null;
}

const PAGE_SIZES = [20, 50, 100] as const;

export function DeliveriesSheet({ webhook, projectId, onOpenChange }: { webhook: WebhookDto | null; projectId: string; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={webhook !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-3xl">
        {webhook ? <DeliveriesPanel key={webhook.id} webhook={webhook} projectId={projectId} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function DeliveriesPanel({ webhook, projectId }: { webhook: WebhookDto; projectId: string }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const params = { page, pageSize };
  const query = useQuery({
    queryKey: qk.webhooks.deliveries(webhook.id, params),
    queryFn: ({ signal }) => api.get<Paginated<WebhookDeliveryDetail>>(`/webhooks/${webhook.id}/deliveries`, { query: params, projectId, signal }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="flex items-center gap-2">
          <History className="size-4 text-muted-foreground" aria-hidden /> Delivery log
        </SheetTitle>
        <SheetDescription className="break-all font-mono text-xs">{webhook.url}</SheetDescription>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={cn('size-4', query.isFetching && 'animate-spin')} /> Refresh
          </Button>
          {data ? <span className="text-xs text-muted-foreground tabular-nums">{data.total} deliveries · kept for 30 days</span> : null}
        </div>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {query.isPending ? (
          <div className="space-y-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={History}
            title="No deliveries yet"
            description="Deliveries appear here once a subscribed event occurs. Use “Send test event” to try the endpoint."
          />
        ) : (
          <div className={cn('rounded-lg border', query.isFetching && 'opacity-70')}>
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead className="text-right">Attempt</TableHead>
                  <TableHead>Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((d) => {
                  const open = expanded === d.id;
                  const hasDetails = d.payload !== undefined || !!d.responseSnippet || !!d.error;
                  return (
                    <Fragment key={d.id}>
                      <TableRow className={cn(open && 'border-b-0 bg-muted/30')}>
                        <TableCell>
                          {hasDetails ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-sm font-mono text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                              aria-expanded={open}
                              onClick={() => setExpanded(open ? null : d.id)}
                            >
                              <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} aria-hidden />
                              {d.event}
                            </button>
                          ) : (
                            <span className="font-mono text-xs">{d.event}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {d.success ? (
                            <span className="inline-flex items-center gap-1 text-sm text-success">
                              <CheckCircle2 className="size-4" /> Delivered
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-sm text-destructive" title={d.error ?? undefined}>
                              <XCircle className="size-4" /> Failed
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <HttpStatusBadge status={d.statusCode} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatMs(d.durationMs)}</TableCell>
                        <TableCell className="text-right tabular-nums">#{d.attempt}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground" title={formatDateTime(d.createdAt)}>
                          {formatRelative(d.createdAt)}
                        </TableCell>
                      </TableRow>
                      {open ? (
                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                          <TableCell colSpan={6} className="space-y-3 whitespace-normal pb-4">
                            {d.error ? (
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground">Error</p>
                                <p className="wrap-break-word text-sm text-destructive">{d.error}</p>
                              </div>
                            ) : null}
                            {d.responseSnippet ? (
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground">Response (first bytes)</p>
                                <JsonView value={d.responseSnippet} className="max-h-48" />
                              </div>
                            ) : null}
                            {d.payload !== undefined ? (
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground">Payload</p>
                                <JsonView value={d.payload} className="max-h-72" />
                              </div>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {data && data.total > 0 ? (
        <div className="border-t px-4">
          <PaginationBar
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            totalPages={data.totalPages}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            pageSizes={PAGE_SIZES}
            disabled={query.isFetching}
          />
        </div>
      ) : null}
    </>
  );
}
