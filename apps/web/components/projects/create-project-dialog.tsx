'use client';

import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { EnvironmentKind, OrganizationDto, ProjectDto } from '@cloudmedia/shared';
import { EnvironmentBadge } from '@/components/common/badges';
import { ByteSizeInput } from '@/components/projects/byte-size-input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatNumber } from '@/lib/utils';

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const CLOUD_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

/** Client-side preview of the slug the server derives from the name. */
export function slugPreview(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a project name').max(120, 'At most 120 characters'),
  slug: z
    .string()
    .trim()
    .refine((v) => v === '' || SLUG_PATTERN.test(v), 'Lowercase letters, digits and hyphens, starting with a letter or digit'),
  cloudName: z
    .string()
    .trim()
    .refine((v) => v === '' || CLOUD_NAME_PATTERN.test(v), '2–63 lowercase letters, digits or hyphens, starting with a letter or digit'),
  description: z.string().max(1000, 'At most 1000 characters'),
  staging: z.boolean(),
  development: z.boolean(),
  visibility: z.enum(['ORGANIZATION', 'RESTRICTED']),
  defaultAccess: z.enum(['DEFAULT', 'PUBLIC', 'SIGNED', 'PRIVATE']),
  maxFileSizeBytes: z.number().int().min(1024, 'At least 1 KB').nullable(),
  storageQuotaBytes: z.number().int().min(1024 ** 2, 'At least 1 MB').nullable(),
});
type FormValues = z.infer<typeof schema>;

const DEFAULTS: FormValues = {
  name: '',
  slug: '',
  cloudName: '',
  description: '',
  staging: false,
  development: false,
  visibility: 'ORGANIZATION',
  defaultAccess: 'DEFAULT',
  maxFileSizeBytes: null,
  storageQuotaBytes: null,
};

export function CreateProjectDialog({
  open,
  onOpenChange,
  organization,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organization: OrganizationDto;
  onCreated: (project: ProjectDto) => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: DEFAULTS });
  const { register, handleSubmit, control, watch, formState, reset } = form;
  const errors = formState.errors;
  const name = watch('name');
  const limitReached = organization.projectCount >= organization.maxProjects;

  const create = useMutation({
    mutationFn: (values: FormValues) => {
      // Production is always created; only the optional environments are sent.
      const environments: EnvironmentKind[] = [];
      if (values.staging) environments.push('STAGING');
      if (values.development) environments.push('DEVELOPMENT');
      return api.post<ProjectDto>('/projects', {
        organizationId: organization.id,
        name: values.name.trim(),
        slug: values.slug.trim() || undefined,
        cloudName: values.cloudName.trim() || undefined,
        description: values.description.trim() || undefined,
        environments,
        visibility: values.visibility,
        defaultAccess: values.defaultAccess === 'DEFAULT' ? undefined : values.defaultAccess,
        maxFileSizeBytes: values.maxFileSizeBytes ?? undefined,
        storageQuotaBytes: values.storageQuotaBytes ?? undefined,
      });
    },
    onSuccess: async (project) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.projects.all }),
        queryClient.invalidateQueries({ queryKey: qk.organizations.all }),
      ]);
      toast.success(`Project “${project.name}” created`, { description: `Cloud name: ${project.cloudName}` });
      reset(DEFAULTS);
      onOpenChange(false);
      onCreated(project);
    },
    onError: (err) => toastError(err),
  });

  const close = (next: boolean) => {
    if (create.isPending) return;
    if (!next) reset(DEFAULTS);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create project</DialogTitle>
          <DialogDescription>
            A project is an isolated media library with its own delivery namespace, API keys and settings.{' '}
            <span className="tabular-nums">
              {formatNumber(organization.projectCount)} of {formatNumber(organization.maxProjects)}
            </span>{' '}
            projects used in {organization.name}.
          </DialogDescription>
        </DialogHeader>

        {limitReached ? (
          <Alert variant="warning">
            <AlertDescription>
              This organization has reached its limit of {formatNumber(organization.maxProjects)} projects. Delete a project or ask a platform
              administrator to raise the limit.
            </AlertDescription>
          </Alert>
        ) : null}

        <form id="create-project-form" className="space-y-6" onSubmit={handleSubmit((values) => create.mutate(values))} noValidate>
          <section className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="project-name">Name</Label>
              <Input id="project-name" autoFocus placeholder="Marketing website" aria-invalid={!!errors.name} {...register('name')} />
              {errors.name ? <p className="text-sm text-destructive">{errors.name.message}</p> : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="project-slug">
                  Slug <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="project-slug"
                  className="font-mono"
                  placeholder={slugPreview(name) || 'marketing-website'}
                  aria-invalid={!!errors.slug}
                  aria-describedby="project-slug-hint"
                  {...register('slug')}
                />
                {errors.slug ? (
                  <p className="text-sm text-destructive">{errors.slug.message}</p>
                ) : (
                  <p id="project-slug-hint" className="text-xs text-muted-foreground">
                    Unique within the organization. Derived from the name when empty.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="project-cloud">
                  Cloud name <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="project-cloud"
                  className="font-mono"
                  placeholder={slugPreview(name) || 'acme-marketing'}
                  aria-invalid={!!errors.cloudName}
                  aria-describedby="project-cloud-hint"
                  {...register('cloudName')}
                />
                {errors.cloudName ? (
                  <p className="text-sm text-destructive">{errors.cloudName.message}</p>
                ) : (
                  <p id="project-cloud-hint" className="text-xs text-muted-foreground">
                    Globally unique delivery namespace (first segment of every media URL). Cannot be changed later.
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-description">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea id="project-description" rows={2} aria-invalid={!!errors.description} {...register('description')} />
              {errors.description ? <p className="text-sm text-destructive">{errors.description.message}</p> : null}
            </div>
          </section>

          <Separator />

          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium">Environments</h3>
              <p className="text-xs text-muted-foreground">
                Each environment is a separate media library with its own cloud name, keys and usage. More can be added later.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
                <Checkbox id="env-production" checked disabled />
                <Label htmlFor="env-production" className="font-normal">
                  <EnvironmentBadge environment="PRODUCTION" />
                </Label>
              </div>
              <Controller
                control={control}
                name="staging"
                render={({ field }) => (
                  <div className="flex items-center gap-2 rounded-md border px-3 py-2">
                    <Checkbox id="env-staging" checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                    <Label htmlFor="env-staging" className="font-normal">
                      <EnvironmentBadge environment="STAGING" />
                    </Label>
                  </div>
                )}
              />
              <Controller
                control={control}
                name="development"
                render={({ field }) => (
                  <div className="flex items-center gap-2 rounded-md border px-3 py-2">
                    <Checkbox id="env-development" checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                    <Label htmlFor="env-development" className="font-normal">
                      <EnvironmentBadge environment="DEVELOPMENT" />
                    </Label>
                  </div>
                )}
              />
            </div>
          </section>

          <Separator />

          <section className="space-y-4">
            <div>
              <h3 className="text-sm font-medium">Initial settings</h3>
              <p className="text-xs text-muted-foreground">Leave a field empty to use the platform default. Everything can be changed later.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="project-visibility">Visibility</Label>
                <Controller
                  control={control}
                  name="visibility"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="project-visibility" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ORGANIZATION">Organization — every member</SelectItem>
                        <SelectItem value="RESTRICTED">Restricted — invited members only</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="project-access">Default access for new assets</Label>
                <Controller
                  control={control}
                  name="defaultAccess"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="project-access" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="DEFAULT">Platform default</SelectItem>
                        <SelectItem value="PUBLIC">Public — permanent URLs</SelectItem>
                        <SelectItem value="SIGNED">Signed — expiring signed URLs</SelectItem>
                        <SelectItem value="PRIVATE">Private — dashboard &amp; API only</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="project-max-file">Max file size</Label>
                <Controller
                  control={control}
                  name="maxFileSizeBytes"
                  render={({ field }) => (
                    <ByteSizeInput
                      id="project-max-file"
                      value={field.value}
                      onChange={field.onChange}
                      units={['KB', 'MB', 'GB']}
                      defaultUnit="MB"
                      placeholder="Platform default"
                      invalid={!!errors.maxFileSizeBytes}
                    />
                  )}
                />
                {errors.maxFileSizeBytes ? <p className="text-sm text-destructive">{errors.maxFileSizeBytes.message}</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="project-quota">Storage quota</Label>
                <Controller
                  control={control}
                  name="storageQuotaBytes"
                  render={({ field }) => (
                    <ByteSizeInput
                      id="project-quota"
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Platform default"
                      invalid={!!errors.storageQuotaBytes}
                      aria-describedby="project-quota-hint"
                    />
                  )}
                />
                {errors.storageQuotaBytes ? (
                  <p className="text-sm text-destructive">{errors.storageQuotaBytes.message}</p>
                ) : (
                  <p id="project-quota-hint" className="text-xs text-muted-foreground">
                    Capped at the organization limit of {formatBytes(organization.storageQuotaBytes)}.
                  </p>
                )}
              </div>
            </div>
          </section>
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="create-project-form" loading={create.isPending} disabled={limitReached}>
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
