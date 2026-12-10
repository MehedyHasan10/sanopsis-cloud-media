'use client';

import { useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Building2, Lock } from 'lucide-react';
import { ROLE_LABELS, type ProjectDto } from '@cloudmedia/shared';
import { EnvironmentBadge } from '@/components/common/badges';
import { CopyButton } from '@/components/common/copy-button';
import { changedFields, useProjectPatch } from '@/components/projects/project-api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { cn, formatDateTime } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a project name').max(120, 'At most 120 characters'),
  description: z.string().max(1000, 'At most 1000 characters'),
  visibility: z.enum(['ORGANIZATION', 'RESTRICTED']),
});
type FormValues = z.infer<typeof schema>;

const VISIBILITY = [
  {
    value: 'ORGANIZATION',
    icon: Building2,
    title: 'Organization',
    description: 'Every member of the organization can open this project with their organization role (or a project-level override).',
  },
  {
    value: 'RESTRICTED',
    icon: Lock,
    title: 'Restricted',
    description: 'Only owners, administrators and members given a project-level role on the Members tab can see or access this project.',
  },
] as const;

export function GeneralSection({ project }: { project: ProjectDto }) {
  const { organizations } = useWorkspace();
  const organization = organizations.find((o) => o.id === project.organizationId);
  const canUpdate = project.permissions.includes('project:update');
  const patch = useProjectPatch(project.id, 'Project updated');

  const values = useMemo<FormValues>(
    () => ({ name: project.name, description: project.description ?? '', visibility: project.visibility }),
    [project.name, project.description, project.visibility],
  );
  const form = useForm<FormValues>({ resolver: zodResolver(schema), values, resetOptions: { keepDirtyValues: true } });
  const { register, control, handleSubmit, formState, reset } = form;

  const onSubmit = handleSubmit((v) => {
    const body = changedFields(project, {
      name: v.name.trim(),
      description: v.description.trim() || null,
      visibility: v.visibility,
    });
    if (Object.keys(body).length === 0) {
      toast.info('No changes to save');
      return;
    }
    patch.mutate(body, { onSuccess: (updated) => reset({ name: updated.name, description: updated.description ?? '', visibility: updated.visibility }) });
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form onSubmit={onSubmit} noValidate>
        <Card>
          <CardHeader>
            <CardTitle>General</CardTitle>
            <CardDescription>Name, description and who in the organization can access this project.</CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset disabled={!canUpdate || patch.isPending} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="general-name">Project name</Label>
                <Input id="general-name" aria-invalid={!!formState.errors.name} {...register('name')} />
                {formState.errors.name ? <p className="text-sm text-destructive">{formState.errors.name.message}</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="general-description">Description</Label>
                <Textarea id="general-description" rows={3} placeholder="What is this project used for?" aria-invalid={!!formState.errors.description} {...register('description')} />
                {formState.errors.description ? <p className="text-sm text-destructive">{formState.errors.description.message}</p> : null}
              </div>
              <div className="space-y-2">
                <Label id="general-visibility-label">Visibility</Label>
                <Controller
                  control={control}
                  name="visibility"
                  render={({ field }) => (
                    <RadioGroup value={field.value} onValueChange={field.onChange} aria-labelledby="general-visibility-label" className="grid gap-3 sm:grid-cols-2">
                      {VISIBILITY.map((option) => (
                        <Label
                          key={option.value}
                          htmlFor={`visibility-${option.value}`}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal leading-normal transition-colors hover:bg-accent/50',
                            field.value === option.value && 'border-primary bg-primary/5',
                          )}
                        >
                          <RadioGroupItem id={`visibility-${option.value}`} value={option.value} className="mt-0.5" />
                          <span className="space-y-1">
                            <span className="flex items-center gap-1.5 font-medium">
                              <option.icon className="size-4 text-muted-foreground" aria-hidden />
                              {option.title}
                            </span>
                            <span className="block text-xs text-muted-foreground">{option.description}</span>
                          </span>
                        </Label>
                      ))}
                    </RadioGroup>
                  )}
                />
              </div>
            </fieldset>
          </CardContent>
          {canUpdate ? (
            <CardFooter className="justify-end gap-2 border-t">
              <Button type="button" variant="outline" disabled={!formState.isDirty || patch.isPending} onClick={() => reset(values)}>
                Discard
              </Button>
              <Button type="submit" loading={patch.isPending} disabled={!formState.isDirty}>
                Save changes
              </Button>
            </CardFooter>
          ) : null}
        </Card>
      </form>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Project details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="space-y-3 text-sm">
            <DetailRow label="Project ID" value={project.id} copy mono />
            <DetailRow label="Slug" value={project.slug} mono />
            <DetailRow label="Cloud name" value={project.cloudName} copy mono />
            <div className="space-y-0.5">
              <dt className="text-xs text-muted-foreground">Environment</dt>
              <dd>
                <EnvironmentBadge environment={project.environment} />
              </dd>
            </div>
            <DetailRow label="Organization" value={organization?.name ?? project.organizationId} />
            <DetailRow label="Your role" value={project.role ? ROLE_LABELS[project.role] : '—'} />
            <DetailRow label="Created" value={formatDateTime(project.createdAt)} />
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}

function DetailRow({ label, value, copy, mono }: { label: string; value: string; copy?: boolean; mono?: boolean }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1">
        <span className={cn('min-w-0 break-all', mono && 'font-mono text-xs')}>{value}</span>
        {copy ? <CopyButton value={value} variant="ghost" size="icon-xs" /> : null}
      </dd>
    </div>
  );
}
