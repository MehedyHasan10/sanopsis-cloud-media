'use client';

import { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Archive, CalendarClock, History, MoreHorizontal, Plus, ShieldCheck } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, type JobDto, type Paginated } from '@cloudmedia/shared';
import type { BackupDto, BackupKind } from '@/lib/api-contract-extensions';
import { JobStatusBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatDateTime, formatMs, formatRelative } from '@/lib/utils';
import { TableCard, TableSkeletonRows, useUrlState } from './admin-shared';
import { BACKUP_KIND_LABELS } from './settings/backup-settings';

const STATUS_VARIANT: Record<BackupDto['status'], 'info' | 'success' | 'destructive'> = { RUNNING: 'info', COMPLETED: 'success', FAILED: 'destructive' };

export function AdminBackups() {
  const url = useUrlState();
  const queryClient = useQueryClient();
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);

  const list = useQuery({
    queryKey: qk.admin.section('backups', { page, pageSize }),
    queryFn: ({ signal }) => api.get<Paginated<BackupDto>>('/admin/backups', { query: { page, pageSize }, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.items.some((b) => b.status === 'RUNNING') ? 5_000 : false),
  });

  const [creating, setCreating] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<BackupDto | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupDto | null>(null);
  const [restoreJob, setRestoreJob] = useState<JobDto | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.admin.section('backups') });

  const verify = useMutation({
    mutationFn: (id: string) => api.post<BackupDto>(`/admin/backups/${id}/verify`),
    onSuccess: () => void invalidate(),
    onError: (err) => toastError(err),
  });
  const restore = useMutation({
    mutationFn: (id: string) => api.post<JobDto>(`/admin/backups/${id}/restore`, { confirm: id }),
    onSuccess: (job) => {
      setRestoreJob(job);
      void invalidate();
      void queryClient.invalidateQueries({ queryKey: qk.system.status });
    },
    onError: (err) => toastError(err),
  });

  const data = list.data;
  const running = data?.items.some((b) => b.status === 'RUNNING') ?? false;

  return (
    <div>
      <PageHeader
        title="Backups"
        description="Database and asset backups. Verify backups regularly — a backup that was never restored is a hope, not a plan."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin/settings?tab=backup">
                <CalendarClock className="size-4" /> Schedule
              </Link>
            </Button>
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Create backup
            </Button>
          </>
        }
      />

      {running ? (
        <Alert variant="info" className="mb-4">
          <History />
          <AlertTitle>A backup is running</AlertTitle>
          <AlertDescription>This list refreshes every 5 seconds until it finishes.</AlertDescription>
        </Alert>
      ) : null}

      {list.isError && !data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon={Archive}
          title="No backups yet"
          description="Create a first backup now and enable the schedule so it happens automatically."
          action={
            <>
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" /> Create backup
              </Button>
              <Button variant="outline" asChild>
                <Link href="/admin/settings?tab=backup">Configure schedule</Link>
              </Button>
            </>
          }
        />
      ) : (
        <TableCard>
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead>Backup</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Trigger</TableHead>
                <TableHead>Destination</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Checksum</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead>Verified</TableHead>
                <TableHead>Restored</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.isLoading || !data ? (
                <TableSkeletonRows cols={11} />
              ) : (
                data.items.map((b) => {
                  const duration = b.finishedAt ? new Date(b.finishedAt).getTime() - new Date(b.startedAt).getTime() : null;
                  return (
                    <TableRow key={b.id}>
                      <TableCell>
                        <p className="font-medium">{BACKUP_KIND_LABELS[b.kind]?.label ?? b.kind}</p>
                        <p className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
                          {b.id.slice(0, 8)}
                          <CopyButton value={b.id} variant="ghost" size="icon-xs" toastMessage="Backup ID copied" />
                        </p>
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <Badge variant={STATUS_VARIANT[b.status] ?? 'outline'}>{b.status.charAt(0) + b.status.slice(1).toLowerCase()}</Badge>
                          {b.error ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <p tabIndex={0} className="max-w-[12rem] truncate text-xs text-destructive">
                                  {b.error}
                                </p>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-sm whitespace-pre-wrap">{b.error}</TooltipContent>
                            </Tooltip>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="capitalize">{b.trigger}</span>
                        {b.createdBy ? <p className="max-w-[10rem] truncate text-xs text-muted-foreground">{b.createdBy.email}</p> : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{b.destination === 's3' ? 'S3' : 'Local'}</Badge>
                        {b.location ? (
                          <p className="max-w-[14rem] truncate font-mono text-xs text-muted-foreground" title={b.location}>
                            {b.location}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{b.sizeBytes !== null ? formatBytes(b.sizeBytes) : '—'}</TableCell>
                      <TableCell>
                        {b.checksum ? (
                          <span className="flex items-center gap-1 font-mono text-xs" title={b.checksum}>
                            {b.checksum.slice(0, 12)}
                            <CopyButton value={b.checksum} variant="ghost" size="icon-xs" toastMessage="Checksum copied" />
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell title={formatDateTime(b.startedAt)}>{formatRelative(b.startedAt)}</TableCell>
                      <TableCell className="tabular-nums">{duration !== null ? formatMs(duration) : b.status === 'RUNNING' ? 'Running…' : '—'}</TableCell>
                      <TableCell title={formatDateTime(b.verifiedAt)}>
                        {b.verifiedAt ? (
                          <span className="flex items-center gap-1 text-success">
                            <ShieldCheck className="size-3.5" aria-hidden /> {formatRelative(b.verifiedAt)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Never</span>
                        )}
                      </TableCell>
                      <TableCell title={formatDateTime(b.restoredAt)}>{b.restoredAt ? formatRelative(b.restoredAt) : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for backup ${b.id.slice(0, 8)}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem disabled={b.status !== 'COMPLETED'} onSelect={() => setVerifyTarget(b)}>
                              <ShieldCheck /> Verify integrity
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" disabled={b.status !== 'COMPLETED'} onSelect={() => setRestoreTarget(b)}>
                              <History /> Restore…
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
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

      <CreateBackupDialog open={creating} onOpenChange={setCreating} onCreated={() => void invalidate()} />

      <ConfirmDialog
        open={verifyTarget !== null}
        onOpenChange={(open) => !open && setVerifyTarget(null)}
        title="Verify this backup?"
        description="The archive is read back and its checksum compared with the recorded one. Large backups can take a while; the platform stays online."
        confirmLabel="Verify"
        destructive={false}
        onConfirm={async () => {
          if (!verifyTarget) return;
          const result = await verify.mutateAsync(verifyTarget.id);
          if (result.error) toast.error('Verification failed', { description: result.error });
          else toast.success('Backup verified');
        }}
      />

      <ConfirmDialog
        open={restoreTarget !== null}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
        title="Restore this backup?"
        description={
          restoreTarget ? (
            <div className="space-y-3">
              <Alert variant="destructive">
                <AlertTriangle />
                <AlertTitle>This overwrites current data</AlertTitle>
                <AlertDescription>
                  <p>
                    Everything created or changed after{' '}
                    <strong>{formatDateTime(restoreTarget.finishedAt ?? restoreTarget.startedAt)}</strong> is lost
                    {restoreTarget.kind === 'DATABASE'
                      ? ' (users, organizations, projects, asset records, settings).'
                      : restoreTarget.kind === 'ASSETS'
                        ? ' in object storage (original files).'
                        : ' — database and stored files.'}
                  </p>
                  <p>The platform is put into maintenance mode for every user while the restore runs and all sessions may be signed out.</p>
                </AlertDescription>
              </Alert>
              <dl className="grid grid-cols-[6rem_1fr] gap-1 text-sm">
                <dt className="text-muted-foreground">Type</dt>
                <dd>{BACKUP_KIND_LABELS[restoreTarget.kind]?.label ?? restoreTarget.kind}</dd>
                <dt className="text-muted-foreground">Size</dt>
                <dd>{restoreTarget.sizeBytes !== null ? formatBytes(restoreTarget.sizeBytes) : '—'}</dd>
                <dt className="text-muted-foreground">Verified</dt>
                <dd>{restoreTarget.verifiedAt ? formatDateTime(restoreTarget.verifiedAt) : 'Never — consider verifying first'}</dd>
              </dl>
            </div>
          ) : undefined
        }
        confirmLabel="Restore and overwrite"
        confirmText={restoreTarget?.id}
        onConfirm={async () => {
          if (restoreTarget) await restore.mutateAsync(restoreTarget.id);
        }}
      />

      <Dialog open={restoreJob !== null} onOpenChange={(open) => !open && setRestoreJob(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore started</DialogTitle>
            <DialogDescription>The restore runs on the maintenance queue. Maintenance mode stays on until it completes.</DialogDescription>
          </DialogHeader>
          {restoreJob ? (
            <dl className="grid grid-cols-[6rem_1fr] items-center gap-2 text-sm">
              <dt className="text-muted-foreground">Job ID</dt>
              <dd className="flex items-center gap-1 font-mono text-xs">
                <span className="break-all">{restoreJob.id}</span>
                <CopyButton value={restoreJob.id} variant="ghost" size="icon-xs" />
              </dd>
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <JobStatusBadge status={restoreJob.status} />
              </dd>
              <dt className="text-muted-foreground">Queue</dt>
              <dd className="font-mono text-xs">{restoreJob.queue}</dd>
            </dl>
          ) : null}
          <DialogFooter>
            <Button variant="outline" asChild>
              <Link href="/admin/queues">Watch queues</Link>
            </Button>
            <Button onClick={() => setRestoreJob(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreateBackupDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [kind, setKind] = useState<BackupKind>('FULL');
  const create = useMutation({
    mutationFn: (k: BackupKind) => api.post<BackupDto>('/admin/backups', { kind: k }),
    onSuccess: () => {
      toast.success('Backup started');
      onCreated();
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });
  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a backup</DialogTitle>
          <DialogDescription>Runs in the background; the platform stays online. The destination follows the backup settings.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={kind} onValueChange={(v) => setKind(v as BackupKind)} className="gap-2">
          {(Object.keys(BACKUP_KIND_LABELS) as BackupKind[]).map((k) => (
            <Label
              key={k}
              htmlFor={`backup-kind-${k}`}
              className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
            >
              <RadioGroupItem value={k} id={`backup-kind-${k}`} className="mt-0.5" />
              <span>
                <span className="block font-medium">{BACKUP_KIND_LABELS[k].label}</span>
                <span className="block text-sm text-muted-foreground">{BACKUP_KIND_LABELS[k].description}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate(kind)} loading={create.isPending}>
            Start backup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
