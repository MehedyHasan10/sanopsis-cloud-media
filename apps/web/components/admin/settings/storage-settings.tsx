'use client';

import { useQuery } from '@tanstack/react-query';
import { useForm, useWatch, type Control, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle } from 'lucide-react';
import type { AdminStorageReport, StorageSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatBytes } from '@/lib/utils';
import { bytesToUnitString, GIB, isNumericString, unitStringToBytes } from '../admin-shared';
import { SettingCard, SettingLoader, useSaveSetting, useSetting } from './setting-shell';

const gb = z
  .string()
  .trim()
  .refine((v) => isNumericString(v, { min: 0 }) && Number(v) > 0, 'Enter a size in GB greater than 0');
const pct = z
  .string()
  .trim()
  .refine((v) => isNumericString(v, { min: 1, max: 100 }), 'Enter a percentage between 1 and 100');

const schema = z
  .object({
    originalsCapGb: gb,
    derivedCapGb: gb,
    tempCapGb: gb,
    reservedFreeGb: gb,
    warningPercent: pct,
    criticalPercent: pct,
  })
  .superRefine((v, ctx) => {
    if (isNumericString(v.warningPercent) && isNumericString(v.criticalPercent) && Number(v.criticalPercent) <= Number(v.warningPercent)) {
      ctx.addIssue({ code: 'custom', path: ['criticalPercent'], message: 'Critical must be higher than warning' });
    }
  });
type FormValues = z.infer<typeof schema>;

const toForm = (v: StorageSetting): FormValues => ({
  originalsCapGb: bytesToUnitString(v.originalsCapBytes, GIB),
  derivedCapGb: bytesToUnitString(v.derivedCapBytes, GIB),
  tempCapGb: bytesToUnitString(v.tempCapBytes, GIB),
  reservedFreeGb: bytesToUnitString(v.reservedFreeBytes, GIB),
  warningPercent: String(v.warningPercent),
  criticalPercent: String(v.criticalPercent),
});

const fromForm = (v: FormValues): StorageSetting => ({
  originalsCapBytes: unitStringToBytes(v.originalsCapGb, GIB),
  derivedCapBytes: unitStringToBytes(v.derivedCapGb, GIB),
  tempCapBytes: unitStringToBytes(v.tempCapGb, GIB),
  reservedFreeBytes: unitStringToBytes(v.reservedFreeGb, GIB),
  warningPercent: Number(v.warningPercent),
  criticalPercent: Number(v.criticalPercent),
});

export function StorageSettings() {
  const query = useSetting<StorageSetting>('storage');
  return <SettingLoader query={query}>{(setting) => <StorageForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function SizeField({ control, name, label, description }: { control: Control<FormValues>; name: FieldPath<FormValues>; label: string; description: string }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="relative">
            <FormControl>
              <Input inputMode="decimal" className="pr-12" {...field} />
            </FormControl>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              {name.endsWith('Percent') ? '%' : 'GB'}
            </span>
          </div>
          <FormDescription className="text-xs">{description}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function StorageForm({ setting }: { setting: SystemSettingDto<StorageSetting> }) {
  const save = useSaveSetting<StorageSetting>('storage', 'Storage allocation saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(setting.value) });
  // Disk capacity from the storage report, to validate the allocation against (optional).
  const report = useQuery({
    queryKey: qk.admin.section('storage'),
    queryFn: ({ signal }) => api.get<AdminStorageReport>('/admin/storage', { signal }),
    staleTime: 60_000,
  });
  const values = useWatch({ control: form.control });
  const diskTotal = report.data?.allocation.diskTotalBytes ?? null;
  const committed = ['originalsCapGb', 'derivedCapGb', 'tempCapGb', 'reservedFreeGb'].reduce((sum, key) => {
    const raw = values[key as keyof FormValues];
    return typeof raw === 'string' && isNumericString(raw, { min: 0 }) ? sum + unitStringToBytes(raw, GIB) : sum;
  }, 0);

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
          title="Storage allocation"
          description="Capacity budgets on the host. Uploads and rendering stop gracefully when a budget is full instead of filling the disk."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toForm(setting.value))}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SizeField control={form.control} name="originalsCapGb" label="Originals cap" description="Uploaded files and their versions." />
            <SizeField control={form.control} name="derivedCapGb" label="Derived cap" description="Transformation cache, thumbnails, HLS, previews." />
            <SizeField control={form.control} name="tempCapGb" label="Temporary cap" description="Resumable upload parts and processing scratch space." />
            <SizeField control={form.control} name="reservedFreeGb" label="Reserved free space" description="Never allocated; keeps the OS and database healthy." />
          </div>
          <div className="rounded-md border bg-muted/30 p-3 text-sm">
            <p>
              Caps + reserve: <span className="font-semibold tabular-nums">{formatBytes(committed)}</span>
              {diskTotal !== null ? (
                <>
                  {' '}
                  of <span className="font-semibold tabular-nums">{formatBytes(diskTotal)}</span> disk capacity
                </>
              ) : null}
            </p>
          </div>
          {diskTotal !== null && committed > diskTotal ? (
            <Alert variant="warning">
              <AlertTriangle />
              <AlertTitle>Larger than the disk</AlertTitle>
              <AlertDescription>The server may refuse this allocation; lower the caps or add capacity first.</AlertDescription>
            </Alert>
          ) : null}
          <Separator />
          <div className="grid gap-4 sm:grid-cols-2">
            <SizeField control={form.control} name="warningPercent" label="Warning threshold" description="Disk usage that raises a warning notification." />
            <SizeField control={form.control} name="criticalPercent" label="Critical threshold" description="Disk usage at which new uploads are refused." />
          </div>
        </SettingCard>
      </form>
    </Form>
  );
}
