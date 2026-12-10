'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, Lock, MailPlus, RotateCw, Search, UserPlus } from 'lucide-react';
import type { InvitationDto, OrganizationDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatDate, formatDateTime, formatRelative } from '@/lib/utils';
import { RoleBadge } from './roles';

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
type StatusFilter = 'all' | InvitationStatus;

const STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  revoked: 'Revoked',
  expired: 'Expired',
};

const STATUS_CLASS: Record<InvitationStatus, string> = {
  pending: 'border-info/40 bg-info/10 text-info',
  accepted: 'border-success/40 bg-success/10 text-success',
  revoked: 'text-muted-foreground',
  expired: 'border-warning/40 bg-warning/10 text-warning',
};

/** Status derived from the invitation's timestamps (accepted > revoked > expired > pending). */
export function invitationStatus(invitation: InvitationDto): InvitationStatus {
  if (invitation.acceptedAt) return 'accepted';
  if (invitation.revokedAt) return 'revoked';
  if (new Date(invitation.expiresAt).getTime() <= Date.now()) return 'expired';
  return 'pending';
}

export function InvitationsTab({ organization, onInvite }: { organization: OrganizationDto; onInvite: () => void }) {
  const canManage = organization.permissions.includes('members:manage');
  if (!canManage) {
    return (
      <EmptyState
        icon={Lock}
        title="Invitations are managed by administrators"
        description={`Only organization owners and administrators can view and send invitations for ${organization.name}. Ask one of them to invite your teammate.`}
      />
    );
  }
  return <InvitationsList organization={organization} onInvite={onInvite} />;
}

function InvitationsList({ organization, onInvite }: { organization: OrganizationDto; onInvite: () => void }) {
  const queryClient = useQueryClient();
  const orgId = organization.id;
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [revoking, setRevoking] = useState<InvitationDto | null>(null);

  const query = useQuery({
    queryKey: qk.organizations.invitations(orgId),
    queryFn: ({ signal }) => api.get<InvitationDto[]>(`/organizations/${orgId}/invitations`, { signal }),
  });

  const rows = useMemo(() => (query.data ?? []).map((invitation) => ({ invitation, status: invitationStatus(invitation) })), [query.data]);
  const counts = useMemo(() => {
    const c: Record<InvitationStatus, number> = { pending: 0, accepted: 0, revoked: 0, expired: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (statusFilter === 'all' || r.status === statusFilter) && (!q || r.invitation.email.includes(q)));
  }, [rows, statusFilter, search]);

  const resend = useMutation({
    mutationFn: (invitation: InvitationDto) =>
      api.post<InvitationDto>(`/organizations/${orgId}/invitations`, { email: invitation.email, role: invitation.role }),
    onSuccess: (invitation) => {
      toast.success('Invitation sent', { description: `A new link was emailed to ${invitation.email}. Earlier links no longer work.` });
      void queryClient.invalidateQueries({ queryKey: qk.organizations.invitations(orgId) });
    },
    onError: (err) => toastError(err),
  });

  const revoke = useMutation({
    mutationFn: (invitation: InvitationDto) => api.delete(`/organizations/${orgId}/invitations/${invitation.id}`),
    onSuccess: (_data, invitation) => {
      toast.success(`Invitation for ${invitation.email} revoked`);
      void queryClient.invalidateQueries({ queryKey: qk.organizations.invitations(orgId) });
    },
    onError: (err) => toastError(err),
  });

  if (query.isLoading) {
    return (
      <Card className="gap-0 py-0">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-b p-4 last:border-0">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-5 w-24" />
            <Skeleton className="ml-auto h-8 w-20" />
          </div>
        ))}
      </Card>
    );
  }
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={MailPlus}
        title="No invitations yet"
        description={`Invite teammates by email. They join ${organization.name} with the role you choose once they accept.`}
        action={
          <Button onClick={onInvite}>
            <UserPlus /> Invite member
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by email"
            aria-label="Search invitations"
            className="pl-8"
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
            <SelectValue>{statusFilter === 'all' ? 'All statuses' : STATUS_LABELS[statusFilter]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {(Object.keys(STATUS_LABELS) as InvitationStatus[]).map((status) => (
              <SelectItem key={status} value={status}>
                {STATUS_LABELS[status]}
                <span className="ml-auto pl-2 text-xs text-muted-foreground tabular-nums">{counts[status]}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground sm:ml-auto">
          {counts.pending} pending · {counts.accepted} accepted
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching invitations"
          description="Try another status or email."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Sent</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map(({ invitation, status }) => {
                const resending = resend.isPending && resend.variables?.id === invitation.id;
                return (
                  <TableRow key={invitation.id}>
                    <TableCell className="pl-4 font-medium">{invitation.email}</TableCell>
                    <TableCell>
                      <RoleBadge role={invitation.role} />
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn(STATUS_CLASS[status])}>
                        {STATUS_LABELS[status]}
                      </Badge>
                      {status === 'accepted' && invitation.acceptedAt ? (
                        <span className="ml-2 text-xs text-muted-foreground">{formatRelative(invitation.acceptedAt)}</span>
                      ) : null}
                      {status === 'revoked' && invitation.revokedAt ? (
                        <span className="ml-2 text-xs text-muted-foreground">{formatRelative(invitation.revokedAt)}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {status === 'pending' || status === 'expired' ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default">{formatRelative(invitation.expiresAt)}</span>
                          </TooltipTrigger>
                          <TooltipContent>{formatDateTime(invitation.expiresAt)}</TooltipContent>
                        </Tooltip>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(invitation.createdAt)}</TableCell>
                    <TableCell className="pr-4">
                      <div className="flex justify-end gap-1">
                        {status !== 'accepted' ? (
                          <Button variant="ghost" size="sm" onClick={() => resend.mutate(invitation)} loading={resending} disabled={resend.isPending}>
                            {resending ? null : <RotateCw />} Resend
                          </Button>
                        ) : null}
                        {status === 'pending' ? (
                          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRevoking(invitation)}>
                            <Ban /> Revoke
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke invitation?"
        description={revoking ? `The link sent to ${revoking.email} will stop working immediately. You can invite them again later.` : undefined}
        confirmLabel="Revoke invitation"
        onConfirm={async () => {
          if (revoking) await revoke.mutateAsync(revoking);
        }}
      />
    </div>
  );
}
