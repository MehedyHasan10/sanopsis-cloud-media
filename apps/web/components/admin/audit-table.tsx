'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileClock } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, type AuditLogDto, type Paginated } from '@cloudmedia/shared';
import { JsonView } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { DateRangeFilter, lastDays, rangeToIso, type DateRange } from '@/components/common/date-range';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { DetailRow, OrganizationPicker, SearchField, TableCard, TableSkeletonRows, Toolbar, useUrlState } from './admin-shared';

type Category = AuditLogDto['category'];
const CATEGORIES: Category[] = ['AUTH', 'SECURITY', 'DATA', 'ADMIN', 'SYSTEM'];
const CATEGORY_VARIANT: Record<Category, 'info' | 'destructive' | 'secondary' | 'default' | 'muted'> = {
  AUTH: 'info',
  SECURITY: 'destructive',
  DATA: 'secondary',
  ADMIN: 'default',
  SYSTEM: 'muted',
};

export function AuditCategoryBadge({ category }: { category: Category }) {
  return <Badge variant={CATEGORY_VARIANT[category] ?? 'outline'}>{category}</Badge>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Paginated audit log table shared by the security (`/admin/logs/security`) and audit
 * (`/admin/logs/audit`) pages. Filters live in the URL.
 */
export function AuditTable({ endpoint, sectionKey, scope }: { endpoint: string; sectionKey: string; scope: 'security' | 'audit' }) {
  const url = useUrlState();
  const q = url.get('q');
  const action = url.get('action');
  const category = url.get('category', 'all');
  const organizationId = url.get('organizationId');
  const orgName = url.get('orgName');
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);
  const fallback = lastDays(30);
  const fromParam = url.get('from');
  const toParam = url.get('to');
  const range: DateRange = { from: DAY.test(fromParam) ? fromParam : fallback.from, to: DAY.test(toParam) ? toParam : fallback.to };
  const iso = rangeToIso(range);

  const [actionText, setActionText] = useState(action);
  const [detail, setDetail] = useState<AuditLogDto | null>(null);

  const params = { q, action, category, organizationId, from: range.from, to: range.to, page, pageSize };
  const list = useQuery({
    queryKey: qk.admin.section(sectionKey, params),
    queryFn: ({ signal }) =>
      api.get<Paginated<AuditLogDto>>(endpoint, {
        query: {
          q,
          action: action || undefined,
          category: scope === 'audit' && category !== 'all' ? category : undefined,
          organizationId: scope === 'audit' && organizationId ? organizationId : undefined,
          from: iso.from,
          to: iso.to,
          page,
          pageSize,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const data = list.data;
  const filtered = q !== '' || action !== '' || category !== 'all' || organizationId !== '';

  return (
    <div>
      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Search email, IP, target…" label="Search events" />
        <form
          className="w-full sm:w-52"
          onSubmit={(e) => {
            e.preventDefault();
            url.set({ action: actionText.trim() || null, page: null });
          }}
        >
          <label htmlFor={`${sectionKey}-action`} className="sr-only">
            Action
          </label>
          <Input
            id={`${sectionKey}-action`}
            value={actionText}
            onChange={(e) => setActionText(e.target.value)}
            onBlur={() => actionText.trim() !== action && url.set({ action: actionText.trim() || null, page: null })}
            placeholder={scope === 'security' ? 'Action, e.g. auth.login.failed' : 'Action, e.g. asset.deleted'}
            className="h-8 font-mono text-xs placeholder:font-sans md:text-xs"
          />
        </form>
        {scope === 'audit' ? (
          <>
            <Select value={category} onValueChange={(v) => url.set({ category: v === 'all' ? null : v, page: null })}>
              <SelectTrigger size="sm" className="w-full sm:w-36" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c.charAt(0) + c.slice(1).toLowerCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <OrganizationPicker
              value={organizationId ? { id: organizationId, label: orgName || 'Selected organization' } : null}
              onChange={(v) => url.set({ organizationId: v?.id ?? null, orgName: v?.label ?? null, page: null })}
            />
          </>
        ) : null}
        <DateRangeFilter value={range} onChange={(r) => url.set({ from: r.from, to: r.to, page: null })} className="w-full sm:ml-auto sm:w-auto" />
      </Toolbar>

      {list.isError && !data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon={FileClock}
          title="No events in this range"
          description={filtered ? 'Try a wider date range or clear the filters.' : 'Try a wider date range.'}
          action={
            filtered ? (
              <Button
                variant="outline"
                onClick={() => {
                  setActionText('');
                  url.set({ q: null, action: null, category: null, organizationId: null, orgName: null, page: null });
                }}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <TableCard>
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Request ID</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.isLoading || !data ? (
                <TableSkeletonRows cols={7} />
              ) : (
                data.items.map((event) => (
                  <TableRow key={event.id} className="cursor-pointer" onClick={() => setDetail(event)}>
                    <TableCell title={formatRelative(event.createdAt)} className="tabular-nums">
                      {formatDateTime(event.createdAt)}
                    </TableCell>
                    <TableCell>
                      <AuditCategoryBadge category={event.category} />
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="font-mono text-xs hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetail(event);
                        }}
                      >
                        {event.action}
                      </button>
                    </TableCell>
                    <TableCell className="max-w-[14rem] truncate">
                      {event.actor.email ?? (event.actor.apiKeyId ? <span className="font-mono text-xs">key {event.actor.apiKeyId.slice(0, 8)}</span> : <span className="text-muted-foreground">System</span>)}
                    </TableCell>
                    <TableCell className="max-w-[14rem] truncate text-xs">
                      {event.targetType ? (
                        <>
                          <span className="text-muted-foreground">{event.targetType}</span>
                          {event.targetId ? <span className="font-mono"> {event.targetId.slice(0, 12)}</span> : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{event.ip ?? '—'}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {event.requestId ? (
                        <span className="flex items-center gap-1">
                          <span className="max-w-[8rem] truncate font-mono text-xs">{event.requestId}</span>
                          <CopyButton value={event.requestId} variant="ghost" size="icon-xs" toastMessage="Request ID copied" />
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {data ? (
            <div className="border-t px-3">
              <PaginationBar
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                totalPages={data.totalPages}
                onPageChange={(p) => url.set({ page: p })}
                onPageSizeChange={(s) => url.set({ pageSize: s, page: null })}
                disabled={list.isFetching}
              />
            </div>
          ) : null}
        </TableCard>
      )}

      <Sheet open={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-lg">
          {detail ? (
            <>
              <SheetHeader>
                <SheetTitle className="break-all font-mono text-base">{detail.action}</SheetTitle>
                <SheetDescription>{formatDateTime(detail.createdAt)}</SheetDescription>
              </SheetHeader>
              <div className="space-y-5 px-4 pb-4">
                <dl className="divide-y">
                  <DetailRow label="Category">
                    <AuditCategoryBadge category={detail.category} />
                  </DetailRow>
                  <DetailRow label="Actor">{detail.actor.email ?? (detail.actor.apiKeyId ? 'API key' : 'System')}</DetailRow>
                  {detail.actor.userId ? (
                    <DetailRow label="User ID" mono>
                      {detail.actor.userId}
                    </DetailRow>
                  ) : null}
                  {detail.actor.apiKeyId ? (
                    <DetailRow label="API key ID" mono>
                      {detail.actor.apiKeyId}
                    </DetailRow>
                  ) : null}
                  <DetailRow label="Target">
                    {detail.targetType ?? '—'}
                    {detail.targetId ? <span className="block break-all font-mono text-xs">{detail.targetId}</span> : null}
                  </DetailRow>
                  {detail.organizationId ? (
                    <DetailRow label="Organization" mono>
                      {detail.organizationId}
                    </DetailRow>
                  ) : null}
                  {detail.projectId ? (
                    <DetailRow label="Project" mono>
                      {detail.projectId}
                    </DetailRow>
                  ) : null}
                  <DetailRow label="IP address" mono>
                    {detail.ip ?? '—'}
                  </DetailRow>
                  <DetailRow label="User agent">
                    <span className="break-words text-xs">{detail.userAgent ?? '—'}</span>
                  </DetailRow>
                  <DetailRow label="Request ID" mono>
                    {detail.requestId ? (
                      <span className="flex items-start gap-1">
                        <span className="break-all">{detail.requestId}</span>
                        <CopyButton value={detail.requestId} variant="ghost" size="icon-xs" toastMessage="Request ID copied" />
                      </span>
                    ) : (
                      '—'
                    )}
                  </DetailRow>
                  <DetailRow label="Event ID" mono>
                    {detail.id}
                  </DetailRow>
                </dl>
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Metadata</h3>
                  <JsonView value={detail.metadata} />
                </div>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
