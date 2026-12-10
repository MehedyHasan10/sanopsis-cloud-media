'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, FilterX, FolderKanban, History, Lock, Search, X } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, type AuditLogDto } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { DateRangeFilter, lastDays, rangeToIso } from '@/components/common/date-range';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { AuditDetailsSheet } from '@/components/activity/audit-details-sheet';
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABELS,
  AUDIT_CATEGORY_VARIANTS,
  actorLabel,
  humanizeAction,
  shortId,
  type AuditCategory,
} from '@/components/activity/audit-format';
import { readPositiveInt, readRange, useUrlState } from '@/components/analytics/use-url-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import type { AuditLogList } from '@/lib/api-contract-extensions';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

type Scope = 'organization' | 'project';

function parseCategory(value: string | null): AuditCategory | null {
  return AUDIT_CATEGORIES.includes(value as AuditCategory) ? (value as AuditCategory) : null;
}

function TableSkeleton() {
  return (
    <div className="space-y-2 rounded-md border p-3">
      {Array.from({ length: 10 }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

function AuditTable({ items, onOpen }: { items: AuditLogDto[]; onOpen: (log: AuditLogDto) => void }) {
  return (
    <Table>
      <TableHeader className="sticky top-0 z-10 bg-background">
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
        {items.map((log) => (
          <TableRow key={log.id} className="cursor-pointer" onClick={() => onOpen(log)}>
            <TableCell className="whitespace-nowrap">
              <button
                type="button"
                className="rounded-sm text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(log);
                }}
                aria-label={`Details of ${humanizeAction(log.action)} at ${formatDateTime(log.createdAt)}`}
              >
                <time dateTime={log.createdAt} className="text-sm">
                  {formatDateTime(log.createdAt)}
                </time>
                <span className="block text-xs text-muted-foreground">{formatRelative(log.createdAt)}</span>
              </button>
            </TableCell>
            <TableCell>
              <Badge variant={AUDIT_CATEGORY_VARIANTS[log.category] ?? 'outline'}>{AUDIT_CATEGORY_LABELS[log.category] ?? log.category}</Badge>
            </TableCell>
            <TableCell className="max-w-64">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="block truncate font-medium">{humanizeAction(log.action)}</span>
                </TooltipTrigger>
                <TooltipContent>
                  <code className="font-mono text-xs">{log.action}</code>
                </TooltipContent>
              </Tooltip>
            </TableCell>
            <TableCell className="max-w-56">
              <span className={cn('block truncate', !log.actor.email && 'font-mono text-xs')} title={actorLabel(log)}>
                {actorLabel(log)}
              </span>
            </TableCell>
            <TableCell className="max-w-48">
              {log.targetType || log.targetId ? (
                <>
                  <span className="block truncate text-sm">{log.targetType ? humanizeAction(log.targetType) : 'Target'}</span>
                  {log.targetId ? (
                    <span className="block truncate font-mono text-xs text-muted-foreground" title={log.targetId}>
                      {shortId(log.targetId, 12)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="font-mono text-xs whitespace-nowrap">{log.ip ?? <span className="text-muted-foreground">—</span>}</TableCell>
            <TableCell onClick={(e) => e.stopPropagation()}>
              {log.requestId ? (
                <span className="flex items-center gap-1">
                  <span className="font-mono text-xs" title={log.requestId}>
                    {shortId(log.requestId, 10)}
                  </span>
                  <CopyButton value={log.requestId} variant="ghost" size="icon-xs" toastMessage="Request ID copied" />
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ActivityView() {
  const ws = useWorkspace();
  const { params, set } = useUrlState();
  const [fallbackRange] = useState(() => lastDays(30));
  const range = readRange(params, fallbackRange);

  const organizationId = ws.organization?.id ?? null;
  const projectId = ws.projectId;
  const wanted: Scope = params.get('scope') === 'project' ? 'project' : 'organization';
  const scope: Scope = wanted === 'project' && projectId ? 'project' : organizationId ? 'organization' : projectId ? 'project' : 'organization';
  const allowed = scope === 'project' ? ws.can('audit:read') : ws.canOrg('audit:read');
  const hasScope = scope === 'project' ? !!projectId : !!organizationId;

  const category = parseCategory(params.get('category'));
  const action = params.get('action')?.trim() || null;
  const actorId = params.get('actorId') || null;
  const actorName = params.get('actor');
  const page = readPositiveInt(params.get('page'), 1);
  const sizeParam = readPositiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const pageSize = (PAGE_SIZES as readonly number[]).includes(sizeParam) ? sizeParam : DEFAULT_PAGE_SIZE;

  const [actionInput, setActionInput] = useState(action ?? '');
  const actionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (actionTimer.current) clearTimeout(actionTimer.current);
    },
    [],
  );
  const onActionInput = (value: string) => {
    setActionInput(value);
    if (actionTimer.current) clearTimeout(actionTimer.current);
    actionTimer.current = setTimeout(() => set({ action: value.trim() || null, page: null }), 400);
  };

  const iso = rangeToIso(range);
  const listParams = {
    ...(scope === 'project' ? { projectId } : { organizationId }),
    category,
    action,
    actorId,
    from: iso.from,
    to: iso.to,
    page,
    pageSize,
  };

  const logs = useQuery({
    queryKey: qk.auditLogs(listParams),
    queryFn: ({ signal }) => api.get<AuditLogList>('/audit-logs', { query: listParams, signal }),
    enabled: !ws.isLoading && hasScope && allowed,
    placeholderData: keepPreviousData,
  });

  const [selected, setSelected] = useState<AuditLogDto | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const openLog = (log: AuditLogDto) => {
    setSelected(log);
    setSheetOpen(true);
  };

  const hasFilters = category !== null || action !== null || actorId !== null;
  const clearFilters = () => {
    setActionInput('');
    if (actionTimer.current) clearTimeout(actionTimer.current);
    set({ category: null, action: null, actorId: null, actor: null, page: null });
  };

  const scopeName = scope === 'project' ? (ws.activeProject?.name ?? 'this project') : (ws.organization?.name ?? 'your organization');
  const items = logs.data?.items ?? [];

  let content: ReactNode;
  if (ws.isLoading) content = <TableSkeleton />;
  else if (!hasScope)
    content = ws.error ? (
      <ErrorState error={ws.error} onRetry={ws.refetch} />
    ) : (
      <EmptyState icon={Building2} title="No organization yet" description="Activity is recorded per organization and project. Create or join an organization first." />
    );
  else if (!allowed)
    content = (
      <EmptyState
        icon={Lock}
        title="You can't view activity logs here"
        description={`Viewing the audit trail of ${scopeName} requires the “audit:read” permission, which organization owners and administrators have. Ask one of them for access${
          scope === 'organization' && projectId ? ', or switch to the current project scope if your project role includes it' : ''
        }.`}
      />
    );
  else if (logs.isPending) content = <TableSkeleton />;
  else if (logs.isError && !logs.data) content = <ErrorState error={logs.error} onRetry={() => void logs.refetch()} title="Could not load activity" />;
  else if (items.length === 0)
    content = hasFilters ? (
      <EmptyState
        icon={FilterX}
        title="No events match these filters"
        description="Try another category or action, widen the date range, or clear the filters."
        action={
          <Button variant="outline" onClick={clearFilters}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={History}
        title="No activity in this period"
        description="Sign-ins, security changes, uploads, deletions and administrative actions are recorded here. Try a wider date range."
      />
    );
  else
    content = (
      <div className={cn('rounded-md border transition-opacity', logs.isPlaceholderData && logs.isFetching && 'opacity-60')}>
        <AuditTable items={items} onOpen={openLog} />
      </div>
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Activity logs"
        description={`Audit trail of sign-ins, security changes and data operations in ${scopeName}.`}
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={scope}
            onValueChange={(v) => {
              if (v === 'organization' || v === 'project') set({ scope: v === 'organization' ? null : v, page: null });
            }}
            aria-label="Activity scope"
          >
            <ToggleGroupItem value="organization" disabled={!organizationId} className="px-3">
              <Building2 className="size-4" aria-hidden /> Organization
            </ToggleGroupItem>
            <ToggleGroupItem value="project" disabled={!projectId} className="px-3">
              <FolderKanban className="size-4" aria-hidden />
              <span className="max-w-40 truncate">{ws.activeProject ? ws.activeProject.name : 'Current project'}</span>
            </ToggleGroupItem>
          </ToggleGroup>
        }
        className="mb-2"
      />

      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center" role="group" aria-label="Activity filters">
        <Select value={category ?? 'all'} onValueChange={(v) => set({ category: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full md:w-48" aria-label="Filter by category">
            <SelectValue placeholder="All categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {AUDIT_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {AUDIT_CATEGORY_LABELS[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative md:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={actionInput}
            onChange={(e) => onActionInput(e.target.value)}
            placeholder="Action, e.g. asset.deleted"
            aria-label="Filter by action"
            className="h-8 pl-8 text-sm"
            spellCheck={false}
          />
        </div>
        <DateRangeFilter value={range} onChange={(r) => set({ from: r.from, to: r.to, page: null })} className="w-full md:w-auto" />
        {actorId ? (
          <Badge variant="secondary" className="h-8 gap-1.5 pr-1 text-sm font-normal">
            Actor: <span className="max-w-40 truncate font-medium">{actorName || shortId(actorId)}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-6"
              aria-label="Remove actor filter"
              onClick={() => set({ actorId: null, actor: null, page: null })}
            >
              <X className="size-3.5" />
            </Button>
          </Badge>
        ) : null}
        {hasFilters ? (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="md:ml-auto">
            <FilterX className="size-4" /> Clear filters
          </Button>
        ) : null}
      </div>

      {content}

      {allowed && logs.data && logs.data.total > 0 ? (
        <PaginationBar
          page={logs.data.page}
          pageSize={pageSize}
          total={logs.data.total}
          totalPages={logs.data.totalPages}
          onPageChange={(p) => set({ page: p === 1 ? null : p })}
          onPageSizeChange={(size) => set({ pageSize: size === DEFAULT_PAGE_SIZE ? null : size, page: null })}
          disabled={logs.isFetching && logs.isPlaceholderData}
        />
      ) : null}

      <AuditDetailsSheet
        log={selected}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onFilterActor={(id, label) => {
          setSheetOpen(false);
          set({ actorId: id, actor: label, page: null });
        }}
      />
    </div>
  );
}
