'use client';

import Link from 'next/link';
import { useForm, type Control, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { DefaultsSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { bytesToUnitString, GIB, isNumericString, MIB, unitStringToBytes } from '../admin-shared';
import { SettingCard, SettingLoader, useSaveSetting, useSetting } from './setting-shell';

const num = (min: number, message: string, integer = true, max?: number) =>
  z
    .string()
    .trim()
    .refine((v) => isNumericString(v, { min, integer, max }), message);

const schema = z.object({
  storageGb: num(0.01, 'Enter a size of at least 0.01 GB', false),
  bandwidthGb: num(0, 'Enter a number ≥ 0 (0 = unlimited)', false),
  maxFileSizeMb: num(1, 'Enter a size of at least 1 MB', false),
  maxProjects: num(1, 'Enter a whole number ≥ 1'),
  defaultAccess: z.enum(['PUBLIC', 'SIGNED', 'PRIVATE']),
  duplicatePolicy: z.enum(['ALLOW', 'REJECT', 'REUSE']),
  trashRetentionDays: num(1, 'Enter a whole number of days between 1 and 3650', true, 3650),
  derivativeRetentionDays: num(1, 'Enter a whole number of days between 1 and 3650', true, 3650),
  apiRateLimitPerMinute: num(1, 'Enter a whole number ≥ 1'),
  authRateLimitPerMinute: num(1, 'Enter a whole number ≥ 1'),
  transformRateLimitPerMinute: num(1, 'Enter a whole number ≥ 1'),
});
type FormValues = z.infer<typeof schema>;

const toForm = (v: DefaultsSetting): FormValues => ({
  storageGb: bytesToUnitString(v.storageQuotaBytes, GIB),
  bandwidthGb: bytesToUnitString(v.bandwidthQuotaBytes, GIB),
  maxFileSizeMb: bytesToUnitString(v.maxFileSizeBytes, MIB),
  maxProjects: String(v.maxProjects),
  defaultAccess: v.defaultAccess,
  duplicatePolicy: v.duplicatePolicy,
  trashRetentionDays: String(v.trashRetentionDays),
  derivativeRetentionDays: String(v.derivativeRetentionDays),
  apiRateLimitPerMinute: String(v.apiRateLimitPerMinute),
  authRateLimitPerMinute: String(v.authRateLimitPerMinute),
  transformRateLimitPerMinute: String(v.transformRateLimitPerMinute),
});

const fromForm = (v: FormValues): DefaultsSetting => ({
  storageQuotaBytes: unitStringToBytes(v.storageGb, GIB),
  bandwidthQuotaBytes: unitStringToBytes(v.bandwidthGb, GIB),
  maxFileSizeBytes: unitStringToBytes(v.maxFileSizeMb, MIB),
  maxProjects: Number(v.maxProjects),
  defaultAccess: v.defaultAccess,
  duplicatePolicy: v.duplicatePolicy,
  trashRetentionDays: Number(v.trashRetentionDays),
  derivativeRetentionDays: Number(v.derivativeRetentionDays),
  apiRateLimitPerMinute: Number(v.apiRateLimitPerMinute),
  authRateLimitPerMinute: Number(v.authRateLimitPerMinute),
  transformRateLimitPerMinute: Number(v.transformRateLimitPerMinute),
});

export function DefaultsSettings() {
  const query = useSetting<DefaultsSetting>('defaults');
  return <SettingLoader query={query}>{(setting) => <DefaultsForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function TextField({
  control,
  name,
  label,
  description,
  suffix,
  inputMode = 'numeric',
}: {
  control: Control<FormValues>;
  name: FieldPath<FormValues>;
  label: string;
  description?: string;
  suffix?: string;
  inputMode?: 'numeric' | 'decimal';
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="relative">
            <FormControl>
              <Input inputMode={inputMode} className={suffix ? 'pr-16' : undefined} {...field} />
            </FormControl>
            {suffix ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span> : null}
          </div>
          {description ? <FormDescription className="text-xs">{description}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function DefaultsForm({ setting }: { setting: SystemSettingDto<DefaultsSetting> }) {
  const save = useSaveSetting<DefaultsSetting>('defaults', 'Defaults saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(setting.value) });

  const onSubmit = async (v: FormValues) => {
    try {
      const saved = await save.mutateAsync(fromForm(v));
      form.reset(toForm(saved.value));
    } catch {
      /* toasted */
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingCard
          title="Defaults"
          description="Applied to new organizations and projects (existing ones keep their values) and platform-wide retention and API limits."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toForm(setting.value))}
        >
          <section className="space-y-4">
            <h3 className="text-sm font-semibold">Quotas for new organizations without a plan</h3>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TextField control={form.control} name="storageGb" label="Storage quota" suffix="GB" inputMode="decimal" description="Per organization" />
              <TextField control={form.control} name="bandwidthGb" label="Bandwidth / month" suffix="GB" inputMode="decimal" description="0 = unlimited" />
              <TextField control={form.control} name="maxFileSizeMb" label="Max file size" suffix="MB" inputMode="decimal" description="Per upload" />
              <TextField control={form.control} name="maxProjects" label="Max projects" description="Per organization" />
            </div>
          </section>

          <Separator />

          <section className="space-y-4">
            <h3 className="text-sm font-semibold">New project behaviour</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="defaultAccess"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Default access for uploads</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="PUBLIC">Public — anyone with the URL</SelectItem>
                        <SelectItem value="SIGNED">Signed — requires a signed URL</SelectItem>
                        <SelectItem value="PRIVATE">Private — dashboard and API only</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="duplicatePolicy"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Duplicate uploads</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="ALLOW">Allow — store every upload</SelectItem>
                        <SelectItem value="REUSE">Reuse — return the existing asset</SelectItem>
                        <SelectItem value="REJECT">Reject — refuse identical files</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription className="text-xs">Duplicates are detected by SHA-256 within a project.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </section>

          <Separator />

          <section className="space-y-4">
            <h3 className="text-sm font-semibold">Retention</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="trashRetentionDays"
                label="Recycle bin retention"
                suffix="days"
                description="Deleted assets are purged automatically after this many days."
              />
              <TextField
                control={form.control}
                name="derivativeRetentionDays"
                label="Unused derivative retention"
                suffix="days"
                description="Cached renditions not requested for this long are removed (re-rendered on demand)."
              />
            </div>
          </section>

          <Separator />

          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">API rate limits</h3>
              <Link href="/admin/limits" className="text-xs font-medium text-primary hover:underline">
                Per-project overrides →
              </Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField control={form.control} name="apiRateLimitPerMinute" label="Per API key" suffix="req/min" description="Default for keys without their own limit" />
              <TextField control={form.control} name="authRateLimitPerMinute" label="Auth endpoints" suffix="req/min" description="Per IP address" />
              <TextField
                control={form.control}
                name="transformRateLimitPerMinute"
                label="Uncached transforms"
                suffix="req/min"
                description="Per IP at the delivery origin"
              />
            </div>
          </section>
        </SettingCard>
      </form>
    </Form>
  );
}
