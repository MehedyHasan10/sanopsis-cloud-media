'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, FolderKanban, Globe2, Lock, Plus, Trash2, UserCog } from 'lucide-react';
import {
  canAssignRole,
  ORG_WIDE_ROLES,
  ROLE_LABELS,
  type MemberDto,
  type OrganizationDto,
  type OrgRole,
  type ProjectDto,
  type ProjectMemberDto,
} from '@cloudmedia/shared';
import { ENVIRONMENT_LABELS, EnvironmentBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, initials } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { assignableRoles, RoleBadge, ROLE_DESCRIPTIONS } from './roles';

function projectLabel(project: ProjectDto, byId: Map<string, ProjectDto>): string {
  const parent = project.parentId ? byId.get(project.parentId) : undefined;
  return parent ? `${parent.name} · ${ENVIRONMENT_LABELS[project.environment]}` : project.name;
}

export function ProjectAccessTab({ organization }: { organization: OrganizationDto }) {
  const { projects, rootProjects, activeProject } = useWorkspace();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const groups = useMemo(
    () => rootProjects.map((root) => ({ root, items: [root, ...projects.filter((p) => p.parentId === root.id)] })),
    [rootProjects, projects],
  );

  const requested = searchParams.get('project');
  const selected = (requested ? byId.get(requested) : undefined) ?? activeProject ?? rootProjects[0] ?? null;

  const selectProject = (id: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('project', id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  if (projects.length === 0 || !selected) {
    return (
      <EmptyState
        icon={FolderKanban}
        title="No projects yet"
        description={`Create a project in ${organization.name} to manage per-project access for your team.`}
        action={
          <Button asChild>
            <Link href="/projects">Go to projects</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <Label htmlFor="project-access-project" className="shrink-0">
          Project
        </Label>
        <Select value={selected.id} onValueChange={selectProject}>
          <SelectTrigger id="project-access-project" className="w-full sm:w-80">
            <SelectValue>{projectLabel(selected, byId)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {groups.map(({ root, items }) => (
              <SelectGroup key={root.id}>
                {items.length > 1 ? <SelectLabel>{root.name}</SelectLabel> : null}
                {items.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="truncate">{items.length > 1 ? ENVIRONMENT_LABELS[p.environment] : projectLabel(p, byId)}</span>
                    {items.length > 1 ? <span className="sr-only"> ({root.name})</span> : null}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <EnvironmentBadge environment={selected.environment} />
          {selected.visibility === 'RESTRICTED' ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="size-3.5" aria-hidden /> Restricted
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Globe2 className="size-3.5" aria-hidden /> Visible to the organization
            </span>
          )}
        </div>
      </div>

      <ProjectAccess key={selected.id} organization={organization} project={selected} label={projectLabel(selected, byId)} />
    </div>
  );
}

function ProjectAccess({ organization, project, label }: { organization: OrganizationDto; project: ProjectDto; label: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = project.permissions.includes('project:members');
  const actorRole = project.role;
  const roleOptions = useMemo(() => assignableRoles(actorRole, { includeOwner: false }), [actorRole]);

  const [newUserId, setNewUserId] = useState<string>('');
  const [newRole, setNewRole] = useState<OrgRole | ''>('');
  const [removing, setRemoving] = useState<ProjectMemberDto | null>(null);

  const overridesQuery = useQuery({
    queryKey: qk.projects.members(project.id),
    queryFn: ({ signal }) => api.get<ProjectMemberDto[]>(`/projects/${project.id}/members`, { signal }),
  });
  const membersQuery = useQuery({
    queryKey: qk.organizations.members(organization.id),
    queryFn: ({ signal }) => api.get<MemberDto[]>(`/organizations/${organization.id}/members`, { signal }),
  });

  const orgMembers = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const overrides = useMemo(() => overridesQuery.data ?? [], [overridesQuery.data]);
  const orgRoleByUser = useMemo(() => new Map(orgMembers.map((m) => [m.userId, m.role])), [orgMembers]);
  const candidates = useMemo(() => {
    const taken = new Set(overrides.map((o) => o.userId));
    return orgMembers.filter((m) => !taken.has(m.userId));
  }, [orgMembers, overrides]);

  const afterChange = (userId: string) => {
    if (userId === user?.id) {
      // Your own effective permissions on this project changed.
      void queryClient.invalidateQueries({ queryKey: qk.projects.all });
    }
  };

  const setOverride = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: OrgRole }) => api.put<ProjectMemberDto[]>(`/projects/${project.id}/members/${userId}`, { role }),
    onSuccess: (data, { userId, role }) => {
      queryClient.setQueryData(qk.projects.members(project.id), data);
      const who = data.find((m) => m.userId === userId);
      toast.success(`${who?.name ?? who?.email ?? 'Member'} is now ${ROLE_LABELS[role]} in ${label}`);
      afterChange(userId);
    },
    onError: (err) => toastError(err),
  });

  const removeOverride = useMutation({
    mutationFn: (member: ProjectMemberDto) => api.delete(`/projects/${project.id}/members/${member.userId}`),
    onSuccess: (_data, member) => {
      queryClient.setQueryData<ProjectMemberDto[]>(qk.projects.members(project.id), (old) => old?.filter((m) => m.userId !== member.userId));
      toast.success(`Removed the project role for ${member.name ?? member.email}`);
      void queryClient.invalidateQueries({ queryKey: qk.projects.members(project.id) });
      afterChange(member.userId);
    },
    onError: (err) => toastError(err),
  });

  const addOverride = () => {
    if (!newUserId || !newRole) return;
    setOverride.mutate(
      { userId: newUserId, role: newRole },
      {
        onSuccess: () => {
          setNewUserId('');
          setNewRole('');
        },
      },
    );
  };

  const selectedCandidate = newUserId ? candidates.find((m) => m.userId === newUserId) : undefined;
  const selectedCandidateRole = selectedCandidate?.role;
  const candidateIsOrgWide = !!selectedCandidateRole && ORG_WIDE_ROLES.includes(selectedCandidateRole);

  return (
    <div className="space-y-4">
      {project.visibility === 'RESTRICTED' ? (
        <Alert variant="warning">
          <Lock />
          <AlertTitle>Restricted project</AlertTitle>
          <AlertDescription>
            Only owners, administrators and the members listed below can see {label}. Everyone listed works with the project role you assign here.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert variant="info">
          <Building2 />
          <AlertTitle>Visible to the whole organization</AlertTitle>
          <AlertDescription>
            Every member of {organization.name} can access {label} with their organization role. A project role below replaces that member&apos;s
            organization role for this project only. Owners and administrators always keep their organization role.
          </AlertDescription>
        </Alert>
      )}

      {canManage ? (
        <Card className="gap-4">
          <CardHeader>
            <CardTitle className="text-base">Add a project role</CardTitle>
            <CardDescription>Give an organization member a different role in this project. Owners cannot be assigned per project.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-2 md:flex-row md:items-end">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor="override-member">Member</Label>
                <Select value={newUserId} onValueChange={setNewUserId} disabled={membersQuery.isLoading || candidates.length === 0}>
                  <SelectTrigger id="override-member" className="w-full">
                    <SelectValue placeholder={membersQuery.isLoading ? 'Loading members…' : candidates.length === 0 ? 'Every member already has a project role' : 'Select a member'}>
                      {selectedCandidate ? (selectedCandidate.name ? `${selectedCandidate.name} (${selectedCandidate.email})` : selectedCandidate.email) : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((m) => (
                      <SelectItem key={m.userId} value={m.userId}>
                        <span className="truncate">{m.name ? `${m.name} (${m.email})` : m.email}</span>
                        <span className="ml-auto pl-2 text-xs text-muted-foreground">{ROLE_LABELS[m.role]}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 md:w-56">
                <Label htmlFor="override-role">Project role</Label>
                <Select value={newRole} onValueChange={(v) => setNewRole(v as OrgRole)}>
                  <SelectTrigger id="override-role" className="w-full">
                    <SelectValue placeholder="Select a role" />
                  </SelectTrigger>
                  <SelectContent>
                    {roleOptions.map((role) => (
                      <SelectItem key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={addOverride} disabled={!newUserId || !newRole} loading={setOverride.isPending && setOverride.variables?.userId === newUserId}>
                <Plus /> Add
              </Button>
            </div>
            {newRole ? <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[newRole]}</p> : null}
            {candidateIsOrgWide ? (
              <p className="text-xs text-warning">
                This member is an {ROLE_LABELS[selectedCandidateRole!]} and keeps full access to every project, so a project role has no effect for them.
              </p>
            ) : null}
            {membersQuery.isError ? <p className="text-xs text-destructive">Could not load organization members. Reload the page and try again.</p> : null}
          </CardContent>
        </Card>
      ) : null}

      {overridesQuery.isLoading ? (
        <Card className="gap-0 py-0">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b p-4 last:border-0">
              <Skeleton className="size-8 rounded-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="ml-auto h-8 w-36" />
            </div>
          ))}
        </Card>
      ) : overridesQuery.isError ? (
        <ErrorState error={overridesQuery.error} onRetry={() => void overridesQuery.refetch()} />
      ) : overrides.length === 0 ? (
        <EmptyState
          icon={UserCog}
          title="No project roles"
          description={
            project.visibility === 'RESTRICTED'
              ? `Only owners and administrators can see ${label}. ${canManage ? 'Add members above to give them access.' : 'Ask a project manager to grant access.'}`
              : `Everyone uses their organization role in ${label}. ${canManage ? 'Add a project role above to change that for a specific member.' : ''}`
          }
        />
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Member</TableHead>
                <TableHead>Organization role</TableHead>
                <TableHead>Project role</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="w-12 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {overrides.map((member) => {
                const orgRole = orgRoleByUser.get(member.userId);
                const editable = canManage && (!actorRole || canAssignRole(actorRole, member.role));
                const busy =
                  (setOverride.isPending && setOverride.variables?.userId === member.userId) ||
                  (removeOverride.isPending && removeOverride.variables?.userId === member.userId);
                return (
                  <TableRow key={member.id}>
                    <TableCell className="pl-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar className="size-8">
                          <AvatarFallback className="bg-primary/10 text-primary">{initials(member.name ?? member.email)}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {member.name ?? member.email.split('@')[0]}
                            {member.userId === user?.id ? <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span> : null}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {orgRole ? <RoleBadge role={orgRole} /> : membersQuery.isLoading ? <Skeleton className="h-5 w-24" /> : <span className="text-muted-foreground">—</span>}
                      {orgRole && ORG_WIDE_ROLES.includes(orgRole) ? (
                        <p className="mt-1 text-xs text-muted-foreground">Organization role applies</p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {editable ? (
                        <Select
                          value={member.role}
                          onValueChange={(v) => v !== member.role && setOverride.mutate({ userId: member.userId, role: v as OrgRole })}
                          disabled={busy}
                        >
                          <SelectTrigger size="sm" className="w-44" aria-label={`Project role of ${member.name ?? member.email}`}>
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
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(member.createdAt)}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {canManage ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Remove project role for ${member.name ?? member.email}`}
                          onClick={() => setRemoving(member)}
                          disabled={busy}
                        >
                          <Trash2 />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      {!canManage ? (
        <p className="text-sm text-muted-foreground">
          Your role in this project ({project.role ? ROLE_LABELS[project.role] : 'none'}) cannot change project access. Project managers, administrators and owners can.
        </p>
      ) : null}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove project role?"
        description={
          removing
            ? project.visibility === 'RESTRICTED'
              ? `${removing.name ?? removing.email} will lose access to ${label} unless they are an owner or administrator.`
              : `${removing.name ?? removing.email} will use their organization role in ${label} again.`
            : undefined
        }
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removing) await removeOverride.mutateAsync(removing);
        }}
      />
    </div>
  );
}
