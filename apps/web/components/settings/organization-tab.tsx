'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowRightLeft, Building2, Check, FolderKanban, HardDrive, Plus, Trash2, Users, Wifi } from 'lucide-react';
import { formatBytes, type OrganizationDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { RoleBadge } from '@/components/team/roles';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatDate, formatNumber } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

export function OrganizationTab() {
  const { organization, organizations, isLoading, error, refetch } = useWorkspace();
  const [createOpen, setCreateOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-56 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (!organization && error) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <div className="space-y-6">
      {organization ? (
        <>
          <DetailsCard key={organization.id} organization={organization} />
          <LimitsCard organization={organization} />
        </>
      ) : (
        <EmptyState
          icon={Building2}
          title="You are not part of an organization"
          description="Organizations hold your projects, media and team. Create one to get started, or accept an invitation from a teammate."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> Create organization
            </Button>
          }
        />
      )}
      {organizations.length > 0 ? <OrganizationsCard onCreate={() => setCreateOpen(true)} /> : null}
      {organization?.permissions.includes('org:delete') ? <DangerZone organization={organization} /> : null}
      <CreateOrganizationDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

const nameSchema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(120, 'At most 120 characters') });
type NameValues = z.infer<typeof nameSchema>;

function DetailsCard({ organization }: { organization: OrganizationDto }) {
  const queryClient = useQueryClient();
  const canEdit = organization.permissions.includes('org:update');
  const form = useForm<NameValues>({ resolver: zodResolver(nameSchema), defaultValues: { name: organization.name } });
  const { reset } = form;

  useEffect(() => {
    reset({ name: organization.name });
  }, [organization.name, reset]);

  const rename = useMutation({
    mutationFn: (values: NameValues) => api.patch<OrganizationDto>(`/organizations/${organization.id}`, { name: values.name.trim() }),
    onSuccess: (updated) => {
      queryClient.setQueryData<OrganizationDto[]>(qk.organizations.all, (old) => old?.map((o) => (o.id === updated.id ? updated : o)));
      void queryClient.invalidateQueries({ queryKey: qk.organizations.all, exact: true });
      reset({ name: updated.name });
      toast.success('Organization renamed');
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Organization</CardTitle>
        <CardDescription>The workspace that owns your projects, media, API keys and team.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {organization.suspended ? (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>This organization is suspended</AlertTitle>
            <AlertDescription>Uploads and changes are blocked; existing media can still be viewed. Contact the platform administrator.</AlertDescription>
          </Alert>
        ) : null}
        <Form {...form}>
          <form onSubmit={form.handleSubmit((values) => rename.mutate(values))} noValidate className="max-w-xl">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <FormControl>
                      <Input {...field} disabled={!canEdit} autoComplete="organization" />
                    </FormControl>
                    {canEdit ? (
                      <Button type="submit" variant="outline" loading={rename.isPending} disabled={!form.formState.isDirty}>
                        Save
                      </Button>
                    ) : null}
                  </div>
                  {!canEdit ? <FormDescription>Only owners and administrators can rename the organization.</FormDescription> : null}
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
        <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <dt className="text-muted-foreground">Slug</dt>
            <dd className="flex items-center gap-1.5">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{organization.slug}</code>
              <CopyButton value={organization.slug} variant="ghost" size="icon-xs" toastMessage="Slug copied" />
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Your role</dt>
            <dd>{organization.role ? <RoleBadge role={organization.role} /> : <span className="text-muted-foreground">—</span>}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Plan</dt>
            <dd className="font-medium">{organization.plan ? organization.plan.name : <span className="font-normal text-muted-foreground">No plan</span>}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Created</dt>
            <dd className="font-medium tabular-nums">{formatDate(organization.createdAt)}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Organization ID</dt>
            <dd className="flex items-center gap-1.5">
              <code className="truncate font-mono text-xs">{organization.id}</code>
              <CopyButton value={organization.id} variant="ghost" size="icon-xs" toastMessage="ID copied" />
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

function quotaLabel(bytes: number): string {
  return bytes > 0 ? formatBytes(bytes) : 'Unlimited';
}

function LimitsCard({ organization }: { organization: OrganizationDto }) {
  const projectsLimited = organization.maxProjects > 0;
  const projectPercent = projectsLimited ? Math.min(100, (organization.projectCount / organization.maxProjects) * 100) : 0;
  const items = [
    {
      icon: HardDrive,
      label: 'Storage quota',
      value: quotaLabel(organization.storageQuotaBytes),
      hint: 'Total stored originals and derivatives across all projects.',
    },
    {
      icon: Wifi,
      label: 'Bandwidth quota',
      value: organization.bandwidthQuotaBytes > 0 ? `${formatBytes(organization.bandwidthQuotaBytes)} / month` : 'Unlimited',
      hint: 'Media delivered from the CDN each calendar month.',
    },
    {
      icon: Users,
      label: 'Members',
      value: formatNumber(organization.memberCount),
      hint: 'People with access to this organization.',
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plan limits</CardTitle>
        <CardDescription>
          {organization.plan ? `Limits from the ${organization.plan.name} plan and any overrides set by your administrator.` : 'Limits set by your administrator.'} A
          value of 0 means unlimited.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <FolderKanban className="size-4" aria-hidden /> Projects
          </div>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {formatNumber(organization.projectCount)}
            <span className="text-base font-normal text-muted-foreground"> / {projectsLimited ? formatNumber(organization.maxProjects) : 'Unlimited'}</span>
          </p>
          {projectsLimited ? (
            <Progress
              value={projectPercent}
              className="mt-3 h-1.5"
              indicatorClassName={cn(projectPercent >= 100 ? 'bg-destructive' : projectPercent >= 80 ? 'bg-warning' : undefined)}
              aria-label="Projects used"
            />
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">Production projects; staging and development environments don&apos;t count.</p>
        </div>
        {items.map(({ icon: Icon, label, value, hint }) => (
          <div key={label} className="rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4" aria-hidden /> {label}
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
            <p className="mt-2 text-xs text-muted-foreground">{hint}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function OrganizationsCard({ onCreate }: { onCreate: () => void }) {
  const { organizations, organization, setOrganizationId } = useWorkspace();
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Your organizations</CardTitle>
        <CardDescription>Switch between organizations you belong to, or create a new one.</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={onCreate}>
            <Plus /> New organization
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="px-0">
        <ul className="divide-y border-t">
          {organizations.map((org) => {
            const current = org.id === organization?.id;
            return (
              <li key={org.id} className="flex flex-col gap-3 px-6 py-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50 text-sm font-semibold text-muted-foreground">
                    {org.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 truncate font-medium">
                      {org.name}
                      {org.suspended ? <Badge variant="destructive">Suspended</Badge> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {org.slug} · {formatNumber(org.projectCount)} {org.projectCount === 1 ? 'project' : 'projects'} · {formatNumber(org.memberCount)}{' '}
                      {org.memberCount === 1 ? 'member' : 'members'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:justify-end">
                  {org.role ? <RoleBadge role={org.role} /> : null}
                  {current ? (
                    <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
                      <Check aria-hidden /> Current
                    </Badge>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setOrganizationId(org.id);
                        toast.success(`Switched to ${org.name}`);
                      }}
                    >
                      <ArrowRightLeft /> Switch
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

const createSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120, 'At most 120 characters'),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(64, 'At most 64 characters')
    .refine((v) => v === '' || SLUG_PATTERN.test(v), '3–64 lowercase letters, digits or hyphens; cannot start or end with a hyphen'),
});
type CreateValues = z.infer<typeof createSchema>;

function CreateOrganizationDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { setOrganizationId } = useWorkspace();
  const form = useForm<CreateValues>({ resolver: zodResolver(createSchema), defaultValues: { name: '', slug: '' } });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ name: '', slug: '' });
  }, [open, reset]);

  const create = useMutation({
    mutationFn: (values: CreateValues) => api.post<OrganizationDto>('/organizations', { name: values.name.trim(), ...(values.slug ? { slug: values.slug } : {}) }),
    onSuccess: (created) => {
      queryClient.setQueryData<OrganizationDto[]>(qk.organizations.all, (old) => (old ? [...old.filter((o) => o.id !== created.id), created] : [created]));
      setOrganizationId(created.id);
      void queryClient.invalidateQueries({ queryKey: qk.organizations.all, exact: true });
      toast.success(`Created ${created.name}`, { description: 'You are now working in the new organization.' });
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create an organization</DialogTitle>
          <DialogDescription>You become its owner. Projects, media and API keys are separate for each organization.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="create-org-form" onSubmit={form.handleSubmit((values) => create.mutate(values))} noValidate className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input placeholder="Acme Inc." autoComplete="organization" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="slug"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Slug <span className="font-normal text-muted-foreground">(optional)</span>
                  </FormLabel>
                  <FormControl>
                    <Input placeholder="acme" autoComplete="off" spellCheck={false} className="font-mono" {...field} />
                  </FormControl>
                  <FormDescription>A unique identifier. Leave empty to generate one from the name.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="create-org-form" loading={create.isPending}>
            Create organization
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DangerZone({ organization }: { organization: OrganizationDto }) {
  const queryClient = useQueryClient();
  const { organizations, setOrganizationId } = useWorkspace();
  const [open, setOpen] = useState(false);

  const remove = useMutation({
    mutationFn: () => api.delete(`/organizations/${organization.id}`),
    onSuccess: () => {
      const next = organizations.find((o) => o.id !== organization.id);
      queryClient.setQueryData<OrganizationDto[]>(qk.organizations.all, (old) => old?.filter((o) => o.id !== organization.id));
      queryClient.removeQueries({ queryKey: qk.organizations.detail(organization.id) });
      if (next) setOrganizationId(next.id);
      void queryClient.invalidateQueries({ queryKey: qk.organizations.all, exact: true });
      void queryClient.invalidateQueries({ queryKey: qk.projects.all });
      toast.success(`Deleted ${organization.name}`, { description: next ? `Switched to ${next.name}.` : undefined });
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-destructive">Danger zone</CardTitle>
        <CardDescription>Irreversible actions for {organization.name}.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4 rounded-lg border border-destructive/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-medium">Delete this organization</p>
            <p className="text-sm text-muted-foreground">
              Deletes every project ({formatNumber(organization.projectCount)}), its media, API keys and webhooks, and removes all{' '}
              {formatNumber(organization.memberCount)} {organization.memberCount === 1 ? 'member' : 'members'}. To leave without deleting, use{' '}
              <Link href="/team" className="text-primary underline-offset-4 hover:underline">
                Team
              </Link>
              .
            </p>
          </div>
          <Button variant="destructive" className="shrink-0" onClick={() => setOpen(true)}>
            <Trash2 /> Delete organization
          </Button>
        </div>
      </CardContent>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${organization.name}?`}
        description="This permanently deletes the organization, all of its projects and media, and revokes every API key. This cannot be undone."
        confirmLabel="Delete organization"
        confirmText={organization.name}
        onConfirm={() => remove.mutateAsync()}
      />
    </Card>
  );
}
