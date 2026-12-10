'use client';

import { useState, type ReactElement } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, CheckCircle2, KeyRound, MoreHorizontal, ShieldCheck, ShieldOff, Trash2, Users } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, type Paginated, type PlatformRole } from '@cloudmedia/shared';
import type { AdminUserDto, AdminUserPatch } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, formatDateTime, formatNumber, formatRelative, initials } from '@/lib/utils';
import { SearchField, SuspendedBadge, TableCard, TableSkeletonRows, Toolbar, useUrlState, YesNo, ReasonDialog } from './admin-shared';

type UserAction =
  | { kind: 'suspend'; user: AdminUserDto }
  | { kind: 'unsuspend'; user: AdminUserDto }
  | { kind: 'promote'; user: AdminUserDto }
  | { kind: 'demote'; user: AdminUserDto }
  | { kind: 'reset2fa'; user: AdminUserDto }
  | { kind: 'delete'; user: AdminUserDto };

export function AdminUsers() {
  const url = useUrlState();
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const q = url.get('q');
  const role = url.get('role', 'all');
  const suspended = url.get('suspended', 'all');
  const page = url.getNumber('page', 1);
  const pageSize = url.getNumber('pageSize', DEFAULT_PAGE_SIZE);
  const params = { q, role, suspended, page, pageSize };

  const list = useQuery({
    queryKey: qk.admin.section('users', params),
    queryFn: ({ signal }) =>
      api.get<Paginated<AdminUserDto>>('/admin/users', {
        query: {
          q,
          platformRole: role === 'all' ? undefined : role,
          suspended: suspended === 'all' ? undefined : suspended,
          page,
          pageSize,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const [action, setAction] = useState<UserAction | null>(null);
  const close = () => setAction(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.admin.section('users') });

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdminUserPatch }) => api.patch<AdminUserDto>(`/admin/users/${id}`, body),
    onSuccess: () => void invalidate(),
    onError: (err) => toastError(err),
  });
  const reset2fa = useMutation({
    mutationFn: (id: string) => api.post<unknown>(`/admin/users/${id}/reset-2fa`),
    onSuccess: () => void invalidate(),
    onError: (err) => toastError(err),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/users/${id}`),
    onSuccess: () => void invalidate(),
    onError: (err) => toastError(err),
  });

  const setRole = async (u: AdminUserDto, platformRole: PlatformRole) => {
    await patch.mutateAsync({ id: u.id, body: { platformRole } });
    toast.success(platformRole === 'SUPER_ADMIN' ? `${u.email} is now a super admin` : `${u.email} is no longer a super admin`);
  };

  const data = list.data;
  const filtered = q !== '' || role !== 'all' || suspended !== 'all';

  return (
    <div>
      <PageHeader title="Users" description="Every account on the platform. Suspended users cannot sign in or use API keys they created." />

      <Toolbar>
        <SearchField value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder="Search email or name…" label="Search users" />
        <Select value={role} onValueChange={(v) => url.set({ role: v === 'all' ? null : v, page: null })}>
          <SelectTrigger size="sm" className="w-full sm:w-44" aria-label="Platform role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            <SelectItem value="SUPER_ADMIN">Super admins</SelectItem>
            <SelectItem value="USER">Regular users</SelectItem>
          </SelectContent>
        </Select>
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
          icon={Users}
          title={filtered ? 'No users match these filters' : 'No users yet'}
          description={filtered ? 'Try a different search or clear the filters.' : 'Users appear here as soon as they register or accept an invitation.'}
          action={
            filtered ? (
              <Button variant="outline" onClick={() => url.set({ q: null, role: null, suspended: null, page: null })}>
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
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-center">Verified</TableHead>
                <TableHead className="text-center">2FA</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Orgs</TableHead>
                <TableHead className="text-right">Sessions</TableHead>
                <TableHead>Last login</TableHead>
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
                data.items.map((u) => {
                  const self = u.id === me?.id;
                  const lockedUntil = u.lockedUntil && new Date(u.lockedUntil).getTime() > list.dataUpdatedAt ? u.lockedUntil : null;
                  return (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar className="size-8">
                            {u.avatarUrl ? <AvatarImage src={u.avatarUrl} alt="" /> : null}
                            <AvatarFallback className="text-xs">{initials(u.name ?? u.email)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="max-w-[16rem] truncate font-medium">
                              {u.name ?? u.email}
                              {self ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}
                            </p>
                            {u.name ? <p className="max-w-[16rem] truncate text-xs text-muted-foreground">{u.email}</p> : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {u.platformRole === 'SUPER_ADMIN' ? <Badge variant="default">Super admin</Badge> : <Badge variant="muted">User</Badge>}
                      </TableCell>
                      <TableCell className="text-center">
                        <YesNo value={u.emailVerified} yes="Email verified" no="Email not verified" />
                      </TableCell>
                      <TableCell className="text-center">
                        <YesNo value={u.twoFactorEnabled} yes="Two-factor enabled" no="Two-factor disabled" />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {u.suspended ? <SuspendedBadge reason={u.suspendedReason} /> : <Badge variant="success">Active</Badge>}
                          {lockedUntil ? (
                            <Badge variant="warning" title={`Locked until ${formatDateTime(lockedUntil)}`}>
                              Locked
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(u.organizationCount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(u.activeSessions)}</TableCell>
                      <TableCell>
                        {u.lastLoginAt ? (
                          <div>
                            <p title={formatDateTime(u.lastLoginAt)}>{formatRelative(u.lastLoginAt)}</p>
                            {u.lastLoginIp ? <p className="font-mono text-xs text-muted-foreground">{u.lastLoginIp}</p> : null}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Never</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{formatDate(u.createdAt)}</TableCell>
                      <TableCell>
                        <UserActionsMenu user={u} self={self} onAction={setAction} />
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

      <ReasonDialog
        open={action?.kind === 'suspend'}
        onOpenChange={(open) => !open && close()}
        title={`Suspend ${action?.user.email ?? 'user'}?`}
        description="The user is signed out everywhere and cannot sign in until unsuspended. Their organizations and assets are not affected."
        confirmLabel="Suspend user"
        onConfirm={async (reason) => {
          if (!action) return;
          await patch.mutateAsync({ id: action.user.id, body: { suspended: true, reason } });
          toast.success(`${action.user.email} suspended`);
        }}
      />
      <ConfirmDialog
        open={action?.kind === 'unsuspend'}
        onOpenChange={(open) => !open && close()}
        title={`Unsuspend ${action?.user.email ?? 'user'}?`}
        description="The user will be able to sign in again."
        confirmLabel="Unsuspend"
        destructive={false}
        onConfirm={async () => {
          if (!action) return;
          await patch.mutateAsync({ id: action.user.id, body: { suspended: false } });
          toast.success(`${action.user.email} unsuspended`);
        }}
      />
      <ConfirmDialog
        open={action?.kind === 'promote'}
        onOpenChange={(open) => !open && close()}
        title={`Make ${action?.user.email ?? 'user'} a super admin?`}
        description="Super admins have full control over every organization, project, asset, user and system setting on this installation."
        confirmLabel="Promote to super admin"
        onConfirm={async () => {
          if (action) await setRole(action.user, 'SUPER_ADMIN');
        }}
      />
      <ConfirmDialog
        open={action?.kind === 'demote'}
        onOpenChange={(open) => !open && close()}
        title={`Remove super admin rights from ${action?.user.email ?? 'user'}?`}
        description="They keep their organization memberships but lose access to the admin panel."
        confirmLabel="Demote"
        onConfirm={async () => {
          if (action) await setRole(action.user, 'USER');
        }}
      />
      <ConfirmDialog
        open={action?.kind === 'reset2fa'}
        onOpenChange={(open) => !open && close()}
        title={`Reset two-factor authentication for ${action?.user.email ?? 'user'}?`}
        description="Their authenticator and recovery codes are removed and active sessions are revoked. Use this only after verifying the user's identity."
        confirmLabel="Reset 2FA"
        onConfirm={async () => {
          if (!action) return;
          await reset2fa.mutateAsync(action.user.id);
          toast.success(`Two-factor authentication reset for ${action.user.email}`);
        }}
      />
      <ConfirmDialog
        open={action?.kind === 'delete'}
        onOpenChange={(open) => !open && close()}
        title={`Delete ${action?.user.email ?? 'user'}?`}
        description="The account, its sessions and memberships are permanently deleted. Organizations they solely own must be transferred first. This cannot be undone."
        confirmLabel="Delete user"
        confirmText={action?.kind === 'delete' ? action.user.email : undefined}
        onConfirm={async () => {
          if (!action) return;
          await remove.mutateAsync(action.user.id);
          toast.success(`${action.user.email} deleted`);
        }}
      />
    </div>
  );
}

function SelfGuard({ self, children }: { self: boolean; children: ReactElement }) {
  if (!self) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div>{children}</div>
      </TooltipTrigger>
      <TooltipContent side="left">You can&apos;t do this to your own account</TooltipContent>
    </Tooltip>
  );
}

function UserActionsMenu({ user, self, onAction }: { user: AdminUserDto; self: boolean; onAction: (a: UserAction) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.email}`}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{user.email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {user.suspended ? (
          <DropdownMenuItem onSelect={() => onAction({ kind: 'unsuspend', user })}>
            <CheckCircle2 /> Unsuspend
          </DropdownMenuItem>
        ) : (
          <SelfGuard self={self}>
            <DropdownMenuItem disabled={self} onSelect={() => onAction({ kind: 'suspend', user })}>
              <Ban /> Suspend…
            </DropdownMenuItem>
          </SelfGuard>
        )}
        {user.platformRole === 'SUPER_ADMIN' ? (
          <SelfGuard self={self}>
            <DropdownMenuItem disabled={self} onSelect={() => onAction({ kind: 'demote', user })}>
              <ShieldOff /> Demote to user
            </DropdownMenuItem>
          </SelfGuard>
        ) : (
          <DropdownMenuItem onSelect={() => onAction({ kind: 'promote', user })}>
            <ShieldCheck /> Promote to super admin
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={!user.twoFactorEnabled} onSelect={() => onAction({ kind: 'reset2fa', user })}>
          <KeyRound /> Reset 2FA
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <SelfGuard self={self}>
          <DropdownMenuItem variant="destructive" disabled={self} onSelect={() => onAction({ kind: 'delete', user })}>
            <Trash2 /> Delete user…
          </DropdownMenuItem>
        </SelfGuard>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
