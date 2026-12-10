'use client';

import { useMemo } from 'react';
import { Controller, useForm, type Control } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { quotaPercent, quotaTone } from '@/components/projects/quota';
import { ByteSizeInput } from '@/components/projects/byte-size-input';
import { FormatPicker } from '@/components/projects/format-picker';
import { changedFields, useProjectPatch, type ProjectSettingsPatch } from '@/components/projects/project-api';
import { StringListEditor } from '@/components/projects/string-list-editor';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { cn, formatBytes, formatPercent } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const MAX_CACHE_AGE = 31_536_000;

/** Mirrors the server's CORS origin rule: `*` or scheme://host[:port] without a path. */
export function validateOrigin(origin: string): string | null {
  if (origin === '*') return null;
  if (!/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin)) return 'Enter an origin like https://www.example.com (scheme, host and optional port; no path)';
  return null;
}

const ACCESS_OPTIONS = [
  { value: 'PUBLIC', title: 'Public', description: 'Permanent public delivery URLs, cacheable by browsers and CDNs.' },
  { value: 'SIGNED', title: 'Signed', description: 'Delivered only through signed, expiring URLs issued by the API.' },
  { value: 'PRIVATE', title: 'Private', description: 'Never delivered publicly; available through the dashboard and authenticated API only.' },
] as const;

const DUPLICATE_OPTIONS = [
  { value: 'ALLOW', title: 'Allow', description: 'Store every upload, even when a file with identical content (SHA-256) already exists.' },
  { value: 'REJECT', title: 'Reject', description: 'Refuse uploads whose content already exists in this project.' },
  { value: 'REUSE', title: 'Reuse', description: 'Return the existing asset (HTTP 200) instead of storing a second copy.' },
] as const;

function buildSchema(limits: { storageMax: number | null }) {
  return z
    .object({
      storageQuotaBytes: z
        .number({ error: 'Enter a storage quota' })
        .int()
        .min(1024 ** 2, 'At least 1 MB')
        .refine((v) => limits.storageMax === null || v <= limits.storageMax, {
          message: limits.storageMax !== null ? `At most the organization limit of ${formatBytes(limits.storageMax)}` : 'Too large',
        })
        .nullable(),
      bandwidthUnlimited: z.boolean(),
      bandwidthQuotaBytes: z.number().int().min(0).nullable(),
      maxFileSizeBytes: z
        .number()
        .int()
        .min(1024, 'At least 1 KB')
        .nullable(),
      allowedFormats: z.array(z.string()).max(100, 'At most 100 formats'),
      defaultAccess: z.enum(['PUBLIC', 'SIGNED', 'PRIVATE']),
      duplicatePolicy: z.enum(['ALLOW', 'REJECT', 'REUSE']),
      strictTransformations: z.boolean(),
      corsOrigins: z.array(z.string()).max(50, 'At most 50 origins'),
      cacheOverride: z.boolean(),
      cacheMaxAge: z.number({ error: 'Enter a number of seconds' }).int('Whole seconds only').min(0).max(MAX_CACHE_AGE, `At most ${MAX_CACHE_AGE} seconds (1 year)`).nullable(),
      trashRetentionDays: z.number({ error: 'Enter a number of days' }).int('Whole days only').min(1, 'At least 1 day').max(365, 'At most 365 days'),
      derivativeRetentionDays: z.number({ error: 'Enter a number of days' }).int('Whole days only').min(1, 'At least 1 day').max(3650, 'At most 3650 days'),
    })
    .superRefine((v, ctx) => {
      if (v.storageQuotaBytes === null) ctx.addIssue({ code: 'custom', path: ['storageQuotaBytes'], message: 'Enter a storage quota' });
      if (v.maxFileSizeBytes === null) ctx.addIssue({ code: 'custom', path: ['maxFileSizeBytes'], message: 'Enter a maximum file size' });
      if (!v.bandwidthUnlimited && (v.bandwidthQuotaBytes === null || v.bandwidthQuotaBytes <= 0)) {
        ctx.addIssue({ code: 'custom', path: ['bandwidthQuotaBytes'], message: 'Enter a monthly bandwidth quota or choose unlimited' });
      }
      if (v.cacheOverride && v.cacheMaxAge === null) {
        ctx.addIssue({ code: 'custom', path: ['cacheMaxAge'], message: 'Enter a cache lifetime in seconds' });
      }
    });
}
type FormValues = z.infer<ReturnType<typeof buildSchema>>;

function toValues(p: ProjectDto): FormValues {
  return {
    storageQuotaBytes: p.storageQuotaBytes,
    bandwidthUnlimited: p.bandwidthQuotaBytes === 0,
    bandwidthQuotaBytes: p.bandwidthQuotaBytes === 0 ? null : p.bandwidthQuotaBytes,
    maxFileSizeBytes: p.maxFileSizeBytes,
    allowedFormats: p.allowedFormats,
    defaultAccess: p.defaultAccess,
    duplicatePolicy: p.duplicatePolicy,
    strictTransformations: p.strictTransformations,
    corsOrigins: p.corsOrigins,
    cacheOverride: p.cacheMaxAge !== null,
    cacheMaxAge: p.cacheMaxAge,
    trashRetentionDays: p.trashRetentionDays,
    derivativeRetentionDays: p.derivativeRetentionDays,
  };
}

function toPatch(v: FormValues): ProjectSettingsPatch {
  return {
    storageQuotaBytes: v.storageQuotaBytes ?? undefined,
    bandwidthQuotaBytes: v.bandwidthUnlimited ? 0 : (v.bandwidthQuotaBytes ?? undefined),
    maxFileSizeBytes: v.maxFileSizeBytes ?? undefined,
    allowedFormats: v.allowedFormats,
    defaultAccess: v.defaultAccess,
    duplicatePolicy: v.duplicatePolicy,
    strictTransformations: v.strictTransformations,
    corsOrigins: v.corsOrigins,
    cacheMaxAge: v.cacheOverride ? v.cacheMaxAge : null,
    trashRetentionDays: v.trashRetentionDays,
    derivativeRetentionDays: v.derivativeRetentionDays,
  };
}

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-sm text-destructive">{message}</p> : null;
}

export function UploadStorageSection({ project }: { project: ProjectDto }) {
  const { organizations } = useWorkspace();
  const organization = organizations.find((o) => o.id === project.organizationId) ?? null;
  const storageMax = organization?.storageQuotaBytes ?? null;
  const canUpdate = project.permissions.includes('project:update');
  const patch = useProjectPatch(project.id, 'Upload & storage settings saved');

  const schema = useMemo(() => buildSchema({ storageMax }), [storageMax]);
  const values = useMemo(() => toValues(project), [project]);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), values, resetOptions: { keepDirtyValues: true } });
  const { control, register, handleSubmit, formState, reset, watch } = form;
  const errors = formState.errors;
  const bandwidthUnlimited = watch('bandwidthUnlimited');
  const cacheOverride = watch('cacheOverride');
  const quota = watch('storageQuotaBytes');

  const usagePercent = quotaPercent(project.storageUsedBytes, project.storageQuotaBytes);

  const onSubmit = handleSubmit((v) => {
    const body = changedFields(project, toPatch(v));
    if (Object.keys(body).length === 0) {
      toast.info('No changes to save');
      return;
    }
    patch.mutate(body, { onSuccess: (updated) => reset(toValues(updated)) });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6 pb-20">
      <fieldset disabled={!canUpdate || patch.isPending} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Storage &amp; bandwidth</CardTitle>
            <CardDescription>Quotas for this environment. Uploads that would exceed the storage quota are rejected.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-lg border bg-muted/30 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="font-medium">Current usage</span>
                <span className="tabular-nums">
                  {formatBytes(project.storageUsedBytes)} <span className="text-muted-foreground">of {formatBytes(project.storageQuotaBytes)}</span>
                  <span className="ml-2 text-muted-foreground">({formatPercent(usagePercent)})</span>
                </span>
              </div>
              <Progress className="mt-2 h-2" value={usagePercent} indicatorClassName={quotaTone(usagePercent)} aria-label="Storage used" />
              {quota !== null && quota < project.storageUsedBytes ? (
                <p className="mt-2 text-xs text-warning">The new quota is below the storage already used; new uploads will be rejected until space is freed.</p>
              ) : null}
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="storage-quota">Storage quota</Label>
                <Controller
                  control={control}
                  name="storageQuotaBytes"
                  render={({ field }) => (
                    <ByteSizeInput id="storage-quota" value={field.value} onChange={field.onChange} invalid={!!errors.storageQuotaBytes} disabled={!canUpdate} />
                  )}
                />
                <FieldError message={errors.storageQuotaBytes?.message} />
                {storageMax !== null ? <p className="text-xs text-muted-foreground">Organization limit: {formatBytes(storageMax)}.</p> : null}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="bandwidth-quota">Monthly bandwidth quota</Label>
                  <Controller
                    control={control}
                    name="bandwidthUnlimited"
                    render={({ field }) => (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Unlimited bandwidth" disabled={!canUpdate} />
                        Unlimited
                      </label>
                    )}
                  />
                </div>
                <Controller
                  control={control}
                  name="bandwidthQuotaBytes"
                  render={({ field }) => (
                    <ByteSizeInput
                      id="bandwidth-quota"
                      value={bandwidthUnlimited ? null : field.value}
                      onChange={field.onChange}
                      placeholder={bandwidthUnlimited ? 'Unlimited' : undefined}
                      disabled={!canUpdate || bandwidthUnlimited}
                      invalid={!!errors.bandwidthQuotaBytes}
                    />
                  )}
                />
                <FieldError message={errors.bandwidthQuotaBytes?.message} />
                <p className="text-xs text-muted-foreground">Delivery traffic per calendar month.</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Upload restrictions</CardTitle>
            <CardDescription>Files are validated by their real content, not their extension.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="max-w-sm space-y-2">
              <Label htmlFor="max-file-size">Maximum file size</Label>
              <Controller
                control={control}
                name="maxFileSizeBytes"
                render={({ field }) => (
                  <ByteSizeInput
                    id="max-file-size"
                    value={field.value}
                    onChange={field.onChange}
                    units={['KB', 'MB', 'GB']}
                    defaultUnit="MB"
                    invalid={!!errors.maxFileSizeBytes}
                    disabled={!canUpdate}
                  />
                )}
              />
              <FieldError message={errors.maxFileSizeBytes?.message} />
              <p className="text-xs text-muted-foreground">Capped by your plan and the platform upload limit.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="allowed-formats">Allowed formats</Label>
              <Controller
                control={control}
                name="allowedFormats"
                render={({ field }) => <FormatPicker id="allowed-formats" value={field.value} onChange={field.onChange} disabled={!canUpdate} />}
              />
              <FieldError message={errors.allowedFormats?.message} />
              <p className="text-xs text-muted-foreground">With nothing selected every supported format is accepted. Formats disabled platform-wide are always rejected.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Defaults &amp; policies</CardTitle>
            <CardDescription>Applied to new uploads unless the request or an upload preset overrides them.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <OptionGroup
              label="Default access"
              name="defaultAccess"
              control={control}
              options={ACCESS_OPTIONS}
              disabled={!canUpdate}
            />
            <OptionGroup
              label="Duplicate uploads"
              name="duplicatePolicy"
              control={control}
              options={DUPLICATE_OPTIONS}
              disabled={!canUpdate}
            />
            <Controller
              control={control}
              name="strictTransformations"
              render={({ field }) => (
                <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
                  <div className="space-y-1">
                    <Label htmlFor="strict-transformations">Strict transformations</Label>
                    <p className="text-sm text-muted-foreground">
                      Only named transformations and signed URLs may create new derivatives. Prevents anyone from generating arbitrary renditions
                      (and storage/processing costs) by editing URLs.
                    </p>
                  </div>
                  <Switch id="strict-transformations" checked={field.value} onCheckedChange={field.onChange} disabled={!canUpdate} />
                </div>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Caching &amp; CORS</CardTitle>
            <CardDescription>How delivered media is cached and which websites may fetch it from scripts.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="max-w-sm space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="cache-max-age">Cache max-age (seconds)</Label>
                <Controller
                  control={control}
                  name="cacheOverride"
                  render={({ field }) => (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Override the platform cache lifetime" disabled={!canUpdate} />
                      Override
                    </label>
                  )}
                />
              </div>
              <Controller
                control={control}
                name="cacheMaxAge"
                render={({ field }) => (
                  <Input
                    id="cache-max-age"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_CACHE_AGE}
                    step={1}
                    className="tabular-nums"
                    placeholder={cacheOverride ? 'e.g. 86400' : 'Platform default'}
                    disabled={!canUpdate || !cacheOverride}
                    aria-invalid={!!errors.cacheMaxAge}
                    value={cacheOverride && field.value !== null ? String(field.value) : ''}
                    onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}
                    onBlur={field.onBlur}
                  />
                )}
              />
              <FieldError message={errors.cacheMaxAge?.message} />
              <p className="text-xs text-muted-foreground">Cache-Control max-age for public media (0 – 31,536,000). Off uses the platform default.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cors-origins">Allowed CORS origins</Label>
              <Controller
                control={control}
                name="corsOrigins"
                render={({ field }) => (
                  <StringListEditor
                    id="cors-origins"
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="https://www.example.com"
                    normalize={(v) => v.trim().replace(/\/+$/, '').toLowerCase()}
                    validate={validateOrigin}
                    max={50}
                    disabled={!canUpdate}
                    emptyText="No origins configured. Use * to allow every origin."
                  />
                )}
              />
              <FieldError message={errors.corsOrigins?.message} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Retention</CardTitle>
            <CardDescription>Automatic clean-up performed by the maintenance worker.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="trash-retention">Recycle bin retention (days)</Label>
              <Input
                id="trash-retention"
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                className="tabular-nums"
                aria-invalid={!!errors.trashRetentionDays}
                {...register('trashRetentionDays', { valueAsNumber: true })}
              />
              <FieldError message={errors.trashRetentionDays?.message} />
              <p className="text-xs text-muted-foreground">Deleted assets are purged permanently after this many days (1 – 365).</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="derivative-retention">Derivative retention (days)</Label>
              <Input
                id="derivative-retention"
                type="number"
                inputMode="numeric"
                min={1}
                max={3650}
                className="tabular-nums"
                aria-invalid={!!errors.derivativeRetentionDays}
                {...register('derivativeRetentionDays', { valueAsNumber: true })}
              />
              <FieldError message={errors.derivativeRetentionDays?.message} />
              <p className="text-xs text-muted-foreground">Unused transformed renditions are removed after this many days and regenerated on demand (1 – 3650).</p>
            </div>
          </CardContent>
        </Card>
      </fieldset>

      {canUpdate && formState.isDirty ? (
        <div className="sticky bottom-4 z-10 flex flex-col gap-3 rounded-lg border bg-background/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">You have unsaved changes.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={patch.isPending} onClick={() => reset(values)}>
              Discard
            </Button>
            <Button type="submit" loading={patch.isPending}>
              Save changes
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

function OptionGroup({
  label,
  name,
  control,
  options,
  disabled,
}: {
  label: string;
  name: 'defaultAccess' | 'duplicatePolicy';
  control: Control<FormValues>;
  options: ReadonlyArray<{ value: string; title: string; description: string }>;
  disabled?: boolean;
}) {
  const labelId = `${name}-label`;
  return (
    <div className="space-y-2">
      <Label id={labelId}>{label}</Label>
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <RadioGroup value={field.value} onValueChange={field.onChange} aria-labelledby={labelId} className="grid gap-3 md:grid-cols-3" disabled={disabled}>
            {options.map((option) => (
              <Label
                key={option.value}
                htmlFor={`${name}-${option.value}`}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal leading-normal transition-colors hover:bg-accent/50',
                  field.value === option.value && 'border-primary bg-primary/5',
                )}
              >
                <RadioGroupItem id={`${name}-${option.value}`} value={option.value} className="mt-0.5" />
                <span className="space-y-1">
                  <span className="block font-medium">{option.title}</span>
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        )}
      />
    </div>
  );
}
