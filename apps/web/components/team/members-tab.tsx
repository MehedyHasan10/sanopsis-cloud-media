'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, LogOut, MoreHorizontal, Search, ShieldCheck, ShieldOff, UserMinus, UserPlus, Users } from 'lucide-react';
import { canAssignRole, ORG_ROLES, ROLE_LABELS, type MemberDto, type OrganizationDto, type OrgRole } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { copyToClipboard, formatDate, formatDateTime, formatRelative, initials, pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { assignableRoles, RoleBadge } from './roles';
import { RoleMatrix } from './role-matrix';

type RoleFilter = 'ALL' | OrgRole;

export function MembersTab({ organization, onInvite }: { organization: OrganizationDto; onInvite?: () => void }) {
  const { user } = useAuth();
  const { organizations, setOrganizationId } = useWorkspace();
  const queryClient = useQueryClient();
  const orgId = organization.id;
  const actorRole = organization.role;
  const canManage = organization.permissions.includes('members:manage');
  const roleOptions = useMemo(() => assignableRoles(actorRole), [actorRole]);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [selfRoleChange, setSelfRoleChange] = useState<{ member: MemberDto; role: OrgRole } | null>(null);
  const [removing, setRemoving] = useState<MemberDto | null>(null);

  const membersQuery = useQuery({
    queryKey: qk.organizations.members(orgId),
    queryFn: ({ signal }) => api.get<MemberDto[]>(`/organizations/${orgId}/members`, { signal }),
  });
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter(
      (m) => (roleFilter === 'ALL' || m.role === roleFilter) && (!q || m.email.toLowerCase().includes(q) || (m.name ?? '').toLowerCase().includes(q)),
    );
  }, [members, search, roleFilter]);

  const roleCounts = useMemo(() => {
    const counts = new Map<OrgRole, number>();
    for (const m of members) counts.set(m.role, (counts.get(m.role) ?? 0) + 1);
    return counts;
  }, [members]);
  const twoFactorCount = members.filter((m) => m.twoFactorEnabled).length;
  const ownerCount = roleCounts.get('OWNER') ?? 0;

  const changeRole = useMutation({
    mutationFn: ({ member, role }: { member: MemberDto; role: OrgRole }) =>
      api.patch<MemberDto[]>(`/organizations/${orgId}/members/${member.id}`, { role }),
    onSuccess: (data, { member, role }) => {
      queryClient.setQueryData(qk.organizations.members(orgId), data);
      const self = member.userId === user?.id;
      toast.success(self ? `Your role is now ${ROLE_LABELS[role]}` : `${member.name ?? member.email} is now ${ROLE_LABELS[role]}`);
      if (self) {
        // Your own permissions changed: refresh the organization and project permission sets.
        void queryClient.invalidateQueries({ queryKey: qk.organizations.all });
        void queryClient.invalidateQueries({ queryKey: qk.projects.all });
      }
    },
    onError: (err) => toastError(err),
  });

  const removeMember = useMutation({
    mutationFn: (member: MemberDto) => api.delete(`/organizations/${orgId}/members/${member.id}`),
    onSuccess: (_data, member) => {
      const self = member.userId === user?.id;
      if (self) {
        toast.success(`You left ${organization.name}`);
        const next = organizations.find((o) => o.id !== orgId);
        queryClient.setQueryData<OrganizationDto[]>(qk.organizations.all, (old) => old?.filter((o) => o.id !== orgId));
        queryClient.removeQueries({ queryKey: qk.organizations.detail(orgId) });
        if (next) setOrganizationId(next.id);
        void queryClient.invalidateQueries({ queryKey: qk.organizations.all, exact: true });
      } else {
        toast.success(`${member.name ?? member.email} was removed from ${organization.name}`);
        queryClient.setQueryData<MemberDto[]>(qk.organizations.members(orgId), (old) => old?.filter((m) => m.id !== member.id));
        void queryClient.invalidateQueries({ queryKey: qk.organizations.all });
      }
      void queryClient.invalidateQueries({ queryKey: qk.projects.all });
    },
    onError: (err) => toastError(err),
  });

  const onRoleSelect = (member: MemberDto, role: OrgRole) => {
    if (role === member.role) return;
    if (member.userId === user?.id) setSelfRoleChange({ member, role });
    else changeRole.mutate({ member, role });
  };

  const removingSelf = !!removing && removing.userId === user?.id;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email"
            aria-label="Search members"
            className="pl-8"
          />
        </div>
        <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as RoleFilter)}>
          <SelectTrigger className="w-full sm:w-52" aria-label="Filter by role">
            <SelectValue>{roleFilter === 'ALL' ? 'All roles' : ROLE_LABELS[roleFilter]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All roles</SelectItem>
            {ORG_ROLES.map((role) => (
              <SelectItem key={role} value={role}>
                {ROLE_LABELS[role]}
                {membersQuery.data ? <span className="ml-auto pl-2 text-xs text-muted-foreground tabular-nums">{roleCounts.get(role) ?? 0}</span> : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {membersQuery.data ? (
          <p className="text-sm text-muted-foreground sm:ml-auto">
            {pluralize(members.length, 'member')} · {twoFactorCount} with 2FA
          </p>
        ) : null}
      </div>

      {membersQuery.isLoading ? (
        <Card className="gap-0 py-0">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b p-4 last:border-0">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
              <Skeleton className="h-8 w-36" />
            </div>
          ))}
        </Card>
      ) : membersQuery.isError ? (
        <ErrorState error={membersQuery.error} onRetry={() => void membersQuery.refetch()} />
      ) : members.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No members yet"
          description="Invite teammates to collaborate on this organization's projects."
          action={
            canManage && onInvite ? (
              <Button onClick={onInvite}>
                <UserPlus /> Invite member
              </Button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching members"
          description="Try a different name, email or role."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch('');
                setRoleFilter('ALL');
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
                <TableHead className="pl-4">Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>2FA</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="w-12 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((member) => {
                const self = member.userId === user?.id;
                const canEditRole = canManage && !!actorRole && canAssignRole(actorRole, member.role);
                const canRemove = self || (canManage && !!actorRole && canAssignRole(actorRole, member.role));
                const soleOwner = member.role === 'OWNER' && ownerCount <= 1;
                const rowBusy = (changeRole.isPending && changeRole.variables?.member.id === member.id) || (removeMember.isPending && removeMember.variables?.id === member.id);
                return (
                  <TableRow key={member.id}>
                    <TableCell className="pl-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar className="size-8">
                          <AvatarFallback className="bg-primary/10 text-primary">{initials(member.name ?? member.email)}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 truncate font-medium">
                            {member.name ?? member.email.split('@')[0]}
                            {self ? (
                              <Badge variant="muted" className="font-normal">
                                You
                              </Badge>
                            ) : null}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {canEditRole ? (
                        <Select value={member.role} onValueChange={(v) => onRoleSelect(member, v as OrgRole)} disabled={rowBusy}>
                          <SelectTrigger size="sm" className="w-44" aria-label={`Role of ${member.name ?? member.email}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {roleOptions.map((role) => (
                              <SelectItem key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <RoleBadge role={member.role} />
                      )}
                    </TableCell>
                    <TableCell>
                      {member.twoFactorEnabled ? (
                        <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
                          <ShieldCheck aria-hidden /> Enabled
                        </Badge>
                      ) : (
                        <Badge variant="muted">
                          <ShieldOff aria-hidden /> Off
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {member.lastLoginAt ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default tabular-nums">{formatRelative(member.lastLoginAt)}</span>
                          </TooltipTrigger>
                          <TooltipContent>{formatDateTime(member.lastLoginAt)}</TooltipContent>
                        </Tooltip>
                      ) : (
                        'Never'
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(member.joinedAt)}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${member.name ?? member.email}`} disabled={rowBusy}>
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{member.email}</DropdownMenuLabel>
                          <DropdownMenuItem
                            onSelect={async () => {
                              if (await copyToClipboard(member.email)) toast.success('Email copied');
                            }}
                          >
                            <Copy /> Copy email
                          </DropdownMenuItem>
                          {canRemove ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" disabled={soleOwner} onSelect={() => setRemoving(member)}>
                                {self ? <LogOut /> : <UserMinus />}
                                {self ? 'Leave organization' : 'Remove from organization'}
                              </DropdownMenuItem>
                              {soleOwner ? (
                                <p className="px-2 pb-1.5 text-xs text-muted-foreground">
                                  {self ? 'You are' : 'This is'} the only owner. Make another member an owner first.
                                </p>
                              ) : null}
                            </>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <RoleMatrix currentRole={actorRole} />

      <ConfirmDialog
        open={!!selfRoleChange}
        onOpenChange={(open) => !open && setSelfRoleChange(null)}
        title="Change your own role?"
        description={
          selfRoleChange
            ? `You are about to change your role from ${ROLE_LABELS[selfRoleChange.member.role]} to ${ROLE_LABELS[selfRoleChange.role]}. You may lose access to settings you can manage now, and you cannot raise your role again yourself.`
            : undefined
        }
        confirmLabel="Change my role"
        onConfirm={async () => {
          if (selfRoleChange) await changeRole.mutateAsync(selfRoleChange);
        }}
      />

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removingSelf ? `Leave ${organization.name}?` : `Remove ${removing?.name ?? removing?.email ?? 'member'}?`}
        description={
          removingSelf
            ? 'You will immediately lose access to every project in this organization. To come back, an owner or administrator has to invite you again.'
            : `${removing?.email ?? 'This member'} will immediately lose access to every project in ${organization.name}, including any project-level access overrides. Their uploads stay in place.`
        }
        confirmLabel={removingSelf ? 'Leave organization' : 'Remove member'}
        onConfirm={async () => {
          if (removing) await removeMember.mutateAsync(removing);
        }}
      />
    </div>
  );
}
