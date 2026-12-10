'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Trash2, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  ORG_ROLES,
  ORG_WIDE_ROLES,
  ROLE_LABELS,
  canAssignRole,
  type MemberDto,
  type OrgRole,
  type ProjectDto,
  type ProjectMemberDto,
} from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ENVIRONMENT_LABELS } from '@/components/common/badges';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, initials } from '@/lib/utils';

export function MembersSection({ project }: { project: ProjectDto }) {
  const queryClient = useQueryClient();
  const canManage = project.permissions.includes('project:members');
  const actorRole = project.role;
  const assignable = useMemo(
    () => ORG_ROLES.filter((r) => r !== 'OWNER' && actorRole !== null && canAssignRole(actorRole, r)),
    [actorRole],
  );

  const membersQuery = useQuery({
    queryKey: qk.projects.members(project.id),
    queryFn: ({ signal }) => api.get<ProjectMemberDto[]>(`/projects/${project.id}/members`, { signal }),
  });
  const orgMembersQuery = useQuery({
    queryKey: qk.organizations.members(project.organizationId),
    queryFn: ({ signal }) => api.get<MemberDto[]>(`/organizations/${project.organizationId}/members`, { signal }),
  });

  const orgByUser = useMemo(() => new Map((orgMembersQuery.data ?? []).map((m) => [m.userId, m])), [orgMembersQuery.data]);
  const overridden = useMemo(() => new Set((membersQuery.data ?? []).map((m) => m.userId)), [membersQuery.data]);
  const candidates = useMemo(
    () => (orgMembersQuery.data ?? []).filter((m) => !overridden.has(m.userId) && !ORG_WIDE_ROLES.includes(m.role)),
    [orgMembersQuery.data, overridden],
  );

  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<OrgRole | ''>('');
  const [removing, setRemoving] = useState<ProjectMemberDto | null>(null);

  const setMember = useMutation({
    mutationFn: (input: { userId: string; role: OrgRole }) =>
      api.put<ProjectMemberDto[]>(`/projects/${project.id}/members/${input.userId}`, { role: input.role }),
    onSuccess: (list, input) => {
      queryClient.setQueryData(qk.projects.members(project.id), list);
      const member = list.find((m) => m.userId === input.userId);
      toast.success(`${member?.name ?? member?.email ?? 'Member'} is now ${ROLE_LABELS[input.role]} in this project`);
    },
    onError: (err) => toastError(err),
  });

  const removeMember = useMutation({
    mutationFn: (member: ProjectMemberDto) => api.delete(`/projects/${project.id}/members/${member.userId}`),
    onSuccess: async (_, member) => {
      await queryClient.invalidateQueries({ queryKey: qk.projects.members(project.id) });
      toast.success(`Removed the project role of ${member.name ?? member.email}`);
    },
    onError: (err) => toastError(err),
  });

  const add = () => {
    if (!userId || !role) return;
    setMember.mutate(
      { userId, role },
      {
        onSuccess: () => {
          setUserId('');
          setRole('');
        },
      },
    );
  };

  const members = membersQuery.data ?? [];

  return (
    <div className="space-y-6">
      <Alert variant="info">
        <Info />
        <AlertDescription>
          A project role replaces the member&apos;s organization role for the {ENVIRONMENT_LABELS[project.environment].toLowerCase()} environment of this
          project only. Owners and administrators always keep full access.{' '}
          {project.visibility === 'RESTRICTED'
            ? 'This project is restricted: other members can only access it when they are listed here.'
            : 'Use it to give someone more or less access here than elsewhere in the organization.'}
        </AlertDescription>
      </Alert>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add a project role</CardTitle>
            <CardDescription>Choose an organization member and the role they should have in this project.</CardDescription>
          </CardHeader>
          <CardContent>
            {orgMembersQuery.isError ? (
              <ErrorState compact error={orgMembersQuery.error} title="Could not load organization members" onRetry={() => void orgMembersQuery.refetch()} />
            ) : (
              <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="flex-1 space-y-2">
                  <Label htmlFor="pm-user">Member</Label>
                  <Select value={userId} onValueChange={setUserId} disabled={orgMembersQuery.isPending || candidates.length === 0}>
                    <SelectTrigger id="pm-user" className="w-full">
                      <SelectValue
                        placeholder={
                          orgMembersQuery.isPending ? 'Loading members…' : candidates.length === 0 ? 'Every eligible member already has a project role' : 'Select a member'
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {candidates.map((m) => (
                        <SelectItem key={m.userId} value={m.userId}>
                          {m.name ? `${m.name} · ${m.email}` : m.email}
                          <span className="text-muted-foreground"> ({ROLE_LABELS[m.role]})</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 md:w-56">
                  <Label htmlFor="pm-role">Project role</Label>
                  <Select value={role} onValueChange={(v) => setRole(v as OrgRole)}>
                    <SelectTrigger id="pm-role" className="w-full">
                      <SelectValue placeholder="Select a role" />
                    </SelectTrigger>
                    <SelectContent>
                      {assignable.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={add} disabled={!userId || !role} loading={setMember.isPending && setMember.variables?.userId === userId}>
                  <UserPlus className="size-4" /> Add
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-4">
          <CardTitle className="text-base">Project roles</CardTitle>
          <CardDescription>Members whose access to this project differs from their organization role.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {membersQuery.isPending ? (
            <div className="space-y-2 px-6 pb-6">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : membersQuery.isError ? (
            <div className="px-6 pb-6">
              <ErrorState error={membersQuery.error} onRetry={() => void membersQuery.refetch()} />
            </div>
          ) : members.length === 0 ? (
            <div className="px-6 pb-6">
              <EmptyState
                icon={Users}
                title="No project roles"
                description={
                  project.visibility === 'RESTRICTED'
                    ? 'Only owners and administrators can access this restricted project.'
                    : 'Every member uses their organization role in this project.'
                }
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Member</TableHead>
                  <TableHead>Organization role</TableHead>
                  <TableHead>Project role</TableHead>
                  <TableHead className="hidden md:table-cell">Added</TableHead>
                  <TableHead className="pr-6 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => {
                  const orgMember = orgByUser.get(m.userId);
                  const editable = canManage && actorRole !== null && canAssignRole(actorRole, m.role) && m.role !== 'OWNER';
                  return (
                    <TableRow key={m.id}>
                      <TableCell className="pl-6">
                        <div className="flex items-center gap-3">
                          <Avatar className="size-8">
                            <AvatarFallback className="text-xs">{initials(m.name ?? m.email)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{m.name ?? m.email}</p>
                            {m.name ? <p className="truncate text-xs text-muted-foreground">{m.email}</p> : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {orgMember ? <Badge variant="outline">{ROLE_LABELS[orgMember.role]}</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell>
                        {editable ? (
                          <Select value={m.role} onValueChange={(v) => setMember.mutate({ userId: m.userId, role: v as OrgRole })} disabled={setMember.isPending}>
                            <SelectTrigger size="sm" className="w-44" aria-label={`Project role of ${m.name ?? m.email}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {assignable.map((r) => (
                                <SelectItem key={r} value={r}>
                                  {ROLE_LABELS[r]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Badge variant="secondary">{ROLE_LABELS[m.role]}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{formatDate(m.createdAt)}</TableCell>
                      <TableCell className="pr-6 text-right">
                        {canManage ? (
                          <Button variant="ghost" size="icon-sm" aria-label={`Remove project role of ${m.name ?? m.email}`} onClick={() => setRemoving(m)}>
                            <Trash2 className="size-4" />
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove project role?"
        description={
          removing
            ? project.visibility === 'RESTRICTED'
              ? `${removing.name ?? removing.email} will lose access to this restricted project.`
              : `${removing.name ?? removing.email} will use their organization role in this project again.`
            : undefined
        }
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removing) await removeMember.mutateAsync(removing);
        }}
      />
    </div>
  );
}
