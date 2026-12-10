'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Images, LayoutGrid, List, Trash2 } from 'lucide-react';
import { CATEGORY_LABELS, DEFAULT_PAGE_SIZE, type AssetCategory, type AssetStatus, type Paginated } from '@cloudmedia/shared';
import type { AdminAssetDto } from '@/lib/api-contract-extensions';
import { AssetThumb } from '@/components/common/asset-thumb';
import { AccessBadge, AssetStatusBadge } from '@/components/common/badges';
import { JsonView } from '@/components/common/code-block';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatDate, formatDateTime, formatDuration } from '@/lib/utils';
import { DetailRow, OrganizationPicker, ProjectPicker, SearchField, TableCard, TableSkeletonRows, Toolbar, useUrlState } from './admin-shared';

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AssetCategory[];
const STATUSES: AssetStatus[] = ['UPLOADING', 'SCANNING', 'READY', 'QUARANTINED', 'FAILED'];

export function AdminAssets() {
  const url = useUrlState();
  const queryClient = useQueryClient();
  const q = url.get('q');
  const category = url.get('category', 'all');
  const status = url.get('status', 'all');
  const organizationId = url.get('organizationId');
  const orgName = url.get('orgName');
  const projectId = url.get('projectId');
  const projectName = url.get('projectName');
  const view = url.get('view', 'grid') === 'table' ? 'table' : 'grid';
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);

  const list = useQuery({
    queryKey: qk.admin.section('assets', { q, category, status, organizationId, projectId, page, pageSize }),
    queryFn: ({ signal }) =>
      api.get<Paginated<AdminAssetDto>>('/admin/assets', {
        query: {
          q,
          category: category === 'all' ? undefined : category,
          status: status === 'all' ? undefined : status,
          organizationId: organizationId || undefined,
          projectId: projectId || undefined,
          page,
          pageSize,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const [selected, setSelected] = useState<AdminAssetDto | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<AdminAssetDto | null>(null);

  const purge = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/assets/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('assets') });
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('storage') });
    },
    onError: (err) => toastError(err),
  });

  const data = list.data;
  const filtered = q !== '' || category !== 'all' || status !== 'all' || organizationId !== '' || projectId !== '';

  return (
    <div>
      <PageHeader
        title="Assets"
        description="Search every asset on the platform. Use purge for abuse handling: it permanently removes the original, all versions and derivatives."
      />

      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Filename, public ID or SHA-256…" label="Search assets" />
        <OrganizationPicker
          value={organizationId ? { id: organizationId, label: orgName || 'Selected organization' } : null}
          onChange={(v) => url.set({ organizationId: v?.id ?? null, orgName: v?.label ?? null, projectId: null, projectName: null, page: null })}
        />
        <ProjectPicker
          organizationId={organizationId || null}
          value={projectId ? { id: projectId, label: projectName || 'Selected project' } : null}
          onChange={(v) => url.set({ projectId: v?.id ?? null, projectName: v?.label ?? null, page: null })}
        />
        <Select value={category} onValueChange={(v) => url.set({ category: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full sm:w-36" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => url.set({ status: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full sm:w-36" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={view}
          onValueChange={(v) => v && url.set({ view: v === 'grid' ? null : v })}
          className="sm:ml-auto"
          aria-label="View"
        >
          <ToggleGroupItem value="grid" aria-label="Grid view">
            <LayoutGrid className="size-4" />
          </ToggleGroupItem>
          <ToggleGroupItem value="table" aria-label="Table view">
            <List className="size-4" />
          </ToggleGroupItem>
        </ToggleGroup>
      </Toolbar>

      {list.isError && !data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon={Images}
          title={filtered ? 'No assets match' : 'No assets on the platform yet'}
          description={filtered ? 'Try a different search or clear the filters.' : 'Assets appear here as soon as any project uploads media.'}
          action={
            filtered ? (
              <Button
                variant="outline"
                onClick={() => url.set({ q: null, category: null, status: null, organizationId: null, orgName: null, projectId: null, projectName: null, page: null })}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : view === 'grid' ? (
        <div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {list.isLoading || !data
              ? Array.from({ length: 12 }, (_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="aspect-square w-full" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                ))
              : data.items.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => setSelected(asset)}
                    className="group overflow-hidden rounded-lg border bg-card text-left transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <AssetThumb asset={asset} className="aspect-square w-full" />
                    <div className="space-y-1 p-2">
                      <p className="truncate text-sm font-medium" title={asset.filename}>
                        {asset.filename}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {asset.project.name} · {asset.organization.name}
                      </p>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs tabular-nums text-muted-foreground">{formatBytes(asset.size)}</span>
                        {asset.status !== 'READY' ? <AssetStatusBadge status={asset.status} /> : <AccessBadge access={asset.access} />}
                      </div>
                    </div>
                  </button>
                ))}
          </div>
          {data ? (
            <PaginationBar
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              totalPages={data.totalPages}
              onPageChange={(p) => url.set({ page: p })}
              onPageSizeChange={(s) => url.set({ pageSize: s, page: null })}
              disabled={list.isFetching}
            />
          ) : null}
        </div>
      ) : (
        <TableCard>
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="w-14">
                  <span className="sr-only">Preview</span>
                </TableHead>
                <TableHead>Asset</TableHead>
                <TableHead>Project</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Access</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.isLoading || !data ? (
                <TableSkeletonRows cols={8} />
              ) : (
                data.items.map((asset) => (
                  <TableRow key={asset.id} className="cursor-pointer" onClick={() => setSelected(asset)}>
                    <TableCell>
                      <AssetThumb asset={asset} className="size-10 rounded" />
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="max-w-[18rem] text-left focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(asset);
                        }}
                      >
                        <span className="block truncate font-medium">{asset.filename}</span>
                        <span className="block truncate font-mono text-xs text-muted-foreground">{asset.publicId}</span>
                      </button>
                    </TableCell>
                    <TableCell className="max-w-[12rem] truncate">
                      {asset.project.name}
                      <span className="block font-mono text-xs text-muted-foreground">{asset.project.cloudName}</span>
                    </TableCell>
                    <TableCell className="max-w-[12rem] truncate">{asset.organization.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatBytes(asset.size)}</TableCell>
                    <TableCell>
                      <AssetStatusBadge status={asset.status} />
                    </TableCell>
                    <TableCell>
                      <AccessBadge access={asset.access} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{formatDate(asset.createdAt)}</TableCell>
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

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="w-full sm:max-w-lg">
          {selected ? (
            <>
              <SheetHeader>
                <SheetTitle className="truncate">{selected.filename}</SheetTitle>
                <SheetDescription className="truncate font-mono text-xs">{selected.publicId}</SheetDescription>
              </SheetHeader>
              <div className="space-y-5 px-4">
                <AssetThumb asset={selected} fit="contain" className="aspect-video w-full rounded-md border" />
                <div className="flex flex-wrap gap-1.5">
                  <AssetStatusBadge status={selected.status} />
                  <AccessBadge access={selected.access} />
                  <Badge variant="outline">{CATEGORY_LABELS[selected.category]}</Badge>
                  {selected.deletedAt ? <Badge variant="warning">In recycle bin</Badge> : null}
                  {selected.moderationStatus ? <Badge variant="outline">Moderation: {selected.moderationStatus}</Badge> : null}
                </div>
                <dl className="divide-y">
                  <DetailRow label="Organization">{selected.organization.name}</DetailRow>
                  <DetailRow label="Project">
                    {selected.project.name} <span className="font-mono text-xs text-muted-foreground">({selected.project.cloudName})</span>
                  </DetailRow>
                  <DetailRow label="Format">
                    {selected.format.toUpperCase()} <span className="text-muted-foreground">· {selected.mime}</span>
                  </DetailRow>
                  <DetailRow label="Size">{formatBytes(selected.size)}</DetailRow>
                  {selected.width && selected.height ? (
                    <DetailRow label="Dimensions">
                      {selected.width} × {selected.height}
                    </DetailRow>
                  ) : null}
                  {selected.duration !== null ? <DetailRow label="Duration">{formatDuration(selected.duration)}</DetailRow> : null}
                  {selected.pages !== null ? <DetailRow label="Pages">{selected.pages}</DetailRow> : null}
                  <DetailRow label="Version">v{selected.version}</DetailRow>
                  <DetailRow label="SHA-256" mono>
                    <span className="flex items-start gap-1">
                      <span className="break-all">{selected.sha256}</span>
                      <CopyButton value={selected.sha256} variant="ghost" size="icon-xs" />
                    </span>
                  </DetailRow>
                  <DetailRow label="Asset ID" mono>
                    <span className="flex items-start gap-1">
                      <span className="break-all">{selected.id}</span>
                      <CopyButton value={selected.id} variant="ghost" size="icon-xs" />
                    </span>
                  </DetailRow>
                  <DetailRow label="Uploaded by">{selected.uploadedBy ? selected.uploadedBy.email : 'API key / system'}</DetailRow>
                  <DetailRow label="Created">{formatDateTime(selected.createdAt)}</DetailRow>
                  <DetailRow label="Updated">{formatDateTime(selected.updatedAt)}</DetailRow>
                  {selected.tags.length ? (
                    <DetailRow label="Tags">
                      <span className="flex flex-wrap gap-1">
                        {selected.tags.map((t) => (
                          <Badge key={t} variant="secondary">
                            {t}
                          </Badge>
                        ))}
                      </span>
                    </DetailRow>
                  ) : null}
                </dl>
                {selected.url ? (
                  <Button variant="outline" size="sm" asChild>
                    <a href={selected.url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="size-4" /> Open public URL
                    </a>
                  </Button>
                ) : null}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Metadata</h3>
                  <JsonView value={selected.metadata} />
                </div>
              </div>
              <SheetFooter className="border-t">
                <Button variant="destructive" onClick={() => setPurgeTarget(selected)}>
                  <Trash2 className="size-4" /> Purge asset
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={purgeTarget !== null}
        onOpenChange={(open) => !open && setPurgeTarget(null)}
        title="Purge this asset permanently?"
        description="The original file, every version and all derivatives are deleted from storage and the delivery cache is purged. The project owner is not asked. This cannot be undone."
        confirmLabel="Purge asset"
        confirmText={purgeTarget?.publicId}
        onConfirm={async () => {
          if (!purgeTarget) return;
          await purge.mutateAsync(purgeTarget.id);
          toast.success(`${purgeTarget.filename} purged`);
          setSelected(null);
        }}
      />
    </div>
  );
}
