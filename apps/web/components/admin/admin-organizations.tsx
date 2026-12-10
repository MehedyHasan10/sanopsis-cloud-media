'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, Building2, CheckCircle2, MoreHorizontal, Pencil } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, type Paginated } from '@cloudmedia/shared';
import type { AdminOrganizationDto, AdminOrganizationPatch } from '@/lib/api-contract-extensions';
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
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, formatNumber } from '@/lib/utils';
import { formatLimit, ReasonDialog, SearchField, SuspendedBadge, TableCard, TableSkeletonRows, Toolbar, UsageMeter, useUrlState } from './admin-shared';
import { OrganizationEditDialog } from './organization-edit-dialog';

export function AdminOrganizations() {
  const url = useUrlState();
  const queryClient = useQueryClient();
  const q = url.get('q');
  const suspended = url.get('suspended', 'all');
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);
  const editId = url.get('edit');

  const list = useQuery({
    queryKey: qk.admin.section('organizations', { q, suspended, page, pageSize }),
    queryFn: ({ signal }) =>
      api.get<Paginated<AdminOrganizationDto>>('/admin/organizations', {
        query: { q, suspended: suspended === 'all' ? undefined : suspended, page, pageSize },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  // `?edit=<id>` (e.g. from the storage report) opens the editor once the row is on the page.
  const [editing, setEditing] = useState<AdminOrganizationDto | null>(null);
  const editingFromUrl = editId ? (list.data?.items.find((o) => o.id === editId) ?? null) : null;
  const editTarget = editing ?? editingFromUrl;

  const [suspendTarget, setSuspendTarget] = useState<AdminOrganizationDto | null>(null);
  const [unsuspendTarget, setUnsuspendTarget] = useState<AdminOrganizationDto | null>(null);

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdminOrganizationPatch }) => api.patch<AdminOrganizationDto>(`/admin/organizations/${id}`, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.admin.section('organizations') }),
    onError: (err) => toastError(err),
  });

  const data = list.data;
  const filtered = q !== '' || suspended !== 'all';

  return (
    <div>
      <PageHeader title="Organizations" description="Plans, effective quotas and suspension status of every organization." />

      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Search name or slug…" label="Search organizations" />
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
          icon={Building2}
          title={filtered ? 'No organizations match' : 'No organizations yet'}
          description={filtered ? 'Try a different search or clear the filters.' : 'Organizations are created by users from the dashboard.'}
          action={
            filtered ? (
              <Button variant="outline" onClick={() => url.set({ q: null, suspended: null, page: null })}>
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
                <TableHead>Organization</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead className="text-right">Projects</TableHead>
                <TableHead>Storage</TableHead>
                <TableHead>Bandwidth (month)</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.isLoading || !data ? (
                <TableSkeletonRows cols={10} />
              ) : (
                data.items.map((org) => (
                  <TableRow key={org.id}>
                    <TableCell>
                      <p className="max-w-[14rem] truncate font-medium">{org.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{org.slug}</p>
                    </TableCell>
                    <TableCell>
                      {org.plan ? <Badge variant="outline">{org.plan.name}</Badge> : <span className="text-muted-foreground">No plan</span>}
                    </TableCell>
                    <TableCell>
                      {org.owner ? (
                        <div className="max-w-[12rem]">
                          <p className="truncate">{org.owner.name ?? org.owner.email}</p>
                          {org.owner.name ? <p className="truncate text-xs text-muted-foreground">{org.owner.email}</p> : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(org.memberCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(org.projectCount)}
                      <span className="text-muted-foreground"> / {formatLimit(org.maxProjects)}</span>
                    </TableCell>
                    <TableCell>
                      <UsageMeter used={org.storageUsedBytes} quota={org.storageQuotaBytes} label={`${org.name} storage`} />
                    </TableCell>
                    <TableCell>
                      <UsageMeter used={org.bandwidthUsedBytesThisMonth} quota={org.bandwidthQuotaBytes} label={`${org.name} bandwidth`} />
                    </TableCell>
                    <TableCell>{org.suspended ? <SuspendedBadge reason={org.suspendedReason} /> : <Badge variant="success">Active</Badge>}</TableCell>
                    <TableCell className="text-muted-foreground">{formatDate(org.createdAt)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${org.name}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(org)}>
                            <Pencil /> Edit plan & quotas…
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {org.suspended ? (
                            <DropdownMenuItem onSelect={() => setUnsuspendTarget(org)}>
                              <CheckCircle2 /> Unsuspend
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem variant="destructive" onSelect={() => setSuspendTarget(org)}>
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
                onPageChange={(p) => url.set({ page: p })}
                onPageSizeChange={(s) => url.set({ pageSize: s, page: null })}
                disabled={list.isFetching}
              />
            </div>
          ) : null}
        </TableCard>
      )}

      <OrganizationEditDialog
        organization={editTarget}
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
            if (editId) url.set({ edit: null });
          }
        }}
      />
      <ReasonDialog
        open={suspendTarget !== null}
        onOpenChange={(open) => !open && setSuspendTarget(null)}
        title={`Suspend ${suspendTarget?.name ?? 'organization'}?`}
        description="Members lose dashboard access, API keys stop working and delivery of every asset in its projects is blocked until unsuspended."
        confirmLabel="Suspend organization"
        onConfirm={async (reason) => {
          if (!suspendTarget) return;
          await patch.mutateAsync({ id: suspendTarget.id, body: { suspended: true, reason } });
          toast.success(`${suspendTarget.name} suspended`);
        }}
      />
      <ConfirmDialog
        open={unsuspendTarget !== null}
        onOpenChange={(open) => !open && setUnsuspendTarget(null)}
        title={`Unsuspend ${unsuspendTarget?.name ?? 'organization'}?`}
        description="Access, API keys and delivery are restored immediately."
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
