'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, CheckCircle2, CornerDownRight, FolderKanban, MoreHorizontal, Pencil } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, type Paginated } from '@cloudmedia/shared';
import type { AdminProjectDto } from '@/lib/api-contract-extensions';
import { EnvironmentBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatNumber } from '@/lib/utils';
import { OrganizationPicker, ReasonDialog, SearchField, SuspendedBadge, TableCard, TableSkeletonRows, Toolbar, UsageMeter, useUrlState } from './admin-shared';
import { ProjectEditDialog, useProjectPatch } from './project-edit-dialog';

export function AdminProjects() {
  const url = useUrlState();
  const q = url.get('q');
  const organizationId = url.get('organizationId');
  const orgName = url.get('orgName');
  const suspended = url.get('suspended', 'all');
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);

  const list = useQuery({
    queryKey: qk.admin.section('projects', { q, organizationId, suspended, page, pageSize }),
    queryFn: ({ signal }) =>
      api.get<Paginated<AdminProjectDto>>('/admin/projects', {
        query: { q, organizationId: organizationId || undefined, suspended: suspended === 'all' ? undefined : suspended, page, pageSize },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const [editing, setEditing] = useState<AdminProjectDto | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminProjectDto | null>(null);
  const [unsuspendTarget, setUnsuspendTarget] = useState<AdminProjectDto | null>(null);
  const patch = useProjectPatch();

  const data = list.data;
  const filtered = q !== '' || organizationId !== '' || suspended !== 'all';

  return (
    <div>
      <PageHeader title="Projects" description="Quotas, upload limits, API rate limits and suspension for every project and environment." />

      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Search name or cloud name…" label="Search projects" />
        <OrganizationPicker
          value={organizationId ? { id: organizationId, label: orgName || 'Selected organization' } : null}
          onChange={(v) => url.set({ organizationId: v?.id ?? null, orgName: v?.label ?? null, page: null })}
        />
        <Select value={suspended} onValueChange={(v) => url.set({ suspended: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            <SelectItem value="false">Active</SelectItem>
            <SelectItem value="true">Suspended</SelectItem>
          </SelectContent>
        </Select>
      </Toolbar>

      {list.isError && !data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={filtered ? 'No projects match' : 'No projects yet'}
          description={filtered ? 'Try a different search or clear the filters.' : 'Projects are created by organization members from the dashboard.'}
          action={
            filtered ? (
              <Button variant="outline" onClick={() => url.set({ q: null, organizationId: null, orgName: null, suspended: null, page: null })}>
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
                <TableHead>Project</TableHead>
                <TableHead>Cloud name</TableHead>
                <TableHead>Environment</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead className="text-right">Assets</TableHead>
                <TableHead>Storage</TableHead>
                <TableHead>Bandwidth (month)</TableHead>
                <TableHead className="text-right">Max file</TableHead>
                <TableHead className="text-right">API limit</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.isLoading || !data ? (
                <TableSkeletonRows cols={11} />
              ) : (
                data.items.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <span className="flex max-w-[14rem] items-center gap-1.5 font-medium">
                        {p.parentId ? <CornerDownRight className="size-3.5 shrink-0 text-muted-foreground" aria-label="Environment of another project" /> : null}
                        <span className="truncate">{p.name}</span>
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{p.cloudName}</TableCell>
                    <TableCell>
                      <EnvironmentBadge environment={p.environment} />
                    </TableCell>
                    <TableCell className="max-w-[12rem] truncate">{p.organization.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(p.assetCount)}</TableCell>
                    <TableCell>
                      <UsageMeter used={p.storageUsedBytes} quota={p.storageQuotaBytes} label={`${p.name} storage`} />
                    </TableCell>
                    <TableCell>
                      <UsageMeter used={p.bandwidthUsedBytesThisMonth} quota={p.bandwidthQuotaBytes} label={`${p.name} bandwidth`} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.maxFileSizeBytes > 0 ? formatBytes(p.maxFileSizeBytes) : 'No limit'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.apiRateLimitPerMinute === null ? <span className="text-muted-foreground">Default</span> : `${formatNumber(p.apiRateLimitPerMinute)}/min`}
                    </TableCell>
                    <TableCell>{p.suspended ? <SuspendedBadge reason={p.suspendedReason} /> : <Badge variant="success">Active</Badge>}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${p.name}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(p)}>
                            <Pencil /> Edit limits…
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {p.suspended ? (
                            <DropdownMenuItem onSelect={() => setUnsuspendTarget(p)}>
                              <CheckCircle2 /> Unsuspend
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem variant="destructive" onSelect={() => setSuspendTarget(p)}>
                              <Ban /> Suspend…
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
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
                onPageChange={(n) => url.set({ page: n })}
                onPageSizeChange={(s) => url.set({ pageSize: s, page: null })}
                disabled={list.isFetching}
              />
            </div>
          ) : null}
        </TableCard>
      )}

      <ProjectEditDialog project={editing} open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} />
      <ReasonDialog
        open={suspendTarget !== null}
        onOpenChange={(open) => !open && setSuspendTarget(null)}
        title={`Suspend ${suspendTarget?.name ?? 'project'}?`}
        description="Uploads, API keys and delivery for this project are blocked until it is unsuspended."
        confirmLabel="Suspend project"
        onConfirm={async (reason) => {
          if (!suspendTarget) return;
          await patch.mutateAsync({ id: suspendTarget.id, body: { suspended: true, reason } });
          toast.success(`${suspendTarget.name} suspended`);
        }}
      />
      <ConfirmDialog
        open={unsuspendTarget !== null}
        onOpenChange={(open) => !open && setUnsuspendTarget(null)}
        title={`Unsuspend ${unsuspendTarget?.name ?? 'project'}?`}
        description="Uploads, API keys and delivery are restored immediately."
        confirmLabel="Unsuspend"
        destructive={false}
        onConfirm={async () => {
          if (!unsuspendTarget) return;
          await patch.mutateAsync({ id: unsuspendTarget.id, body: { suspended: false } });
          toast.success(`${unsuspendTarget.name} unsuspended`);
        }}
      />
    </div>
  );
}
