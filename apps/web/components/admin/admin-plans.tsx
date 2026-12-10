'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Check, MoreHorizontal, Package, Pencil, Plus, Trash2, X } from 'lucide-react';
import { FEATURE_FLAGS, type FeatureFlag } from '@cloudmedia/shared';
import type { PlanDto, PlanInput } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatNumber } from '@/lib/utils';
import { bytesToUnitString, formatLimit, formatQuota, GIB, isNumericString, MIB, unitStringToBytes } from './admin-shared';
import { usePlans } from './organization-edit-dialog';
import { FEATURE_LABELS } from './settings/features-settings';

function formatPrice(cents: number | null, currency: string | null): string {
  if (cents === null) return '—';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency ?? 'USD' }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency ?? ''}`.trim();
  }
}

export function AdminPlans() {
  const plans = usePlans();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<PlanDto | 'new' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlanDto | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/plans/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.admin.section('plans') }),
    onError: (err) => toastError(err),
  });

  const sorted = plans.data ? [...plans.data].sort((a, b) => Number(b.active) - Number(a.active) || (a.priceMonthlyCents ?? 0) - (b.priceMonthlyCents ?? 0)) : [];

  return (
    <div>
      <PageHeader
        title="Plans"
        description="Quota and feature bundles assigned to organizations. Organization overrides take precedence over plan values."
        actions={
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus className="size-4" /> New plan
          </Button>
        }
      />
      <p className="-mt-3 mb-6 text-xs text-muted-foreground">Prices are informational and reserved for future billing — CloudMedia does not charge customers.</p>

      {plans.isError && !plans.data ? (
        <ErrorState error={plans.error} onRetry={() => void plans.refetch()} />
      ) : !plans.data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-80" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No plans yet"
          description="Without plans, organizations use the platform defaults. Create plans to offer different quota tiers."
          action={
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" /> Create a plan
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sorted.map((plan) => (
            <Card key={plan.id} className={plan.active ? undefined : 'opacity-75'}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {plan.name}
                  {plan.isDefault ? <Badge variant="default">Default</Badge> : null}
                  {!plan.active ? <Badge variant="muted">Inactive</Badge> : null}
                </CardTitle>
                <CardDescription className="font-mono text-xs">{plan.code}</CardDescription>
                <CardAction>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${plan.name}`}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(plan)}>
                        <Pencil /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DeleteItem plan={plan} onSelect={() => setDeleteTarget(plan)} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-2xl font-semibold tabular-nums">
                    {formatPrice(plan.priceMonthlyCents, plan.currency)}
                    {plan.priceMonthlyCents !== null ? <span className="text-sm font-normal text-muted-foreground"> / month</span> : null}
                  </p>
                  {plan.description ? <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p> : null}
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Storage</dt>
                    <dd className="font-medium tabular-nums">{formatQuota(plan.storageQuotaBytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Bandwidth / month</dt>
                    <dd className="font-medium tabular-nums">{formatQuota(plan.bandwidthQuotaBytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Projects</dt>
                    <dd className="font-medium tabular-nums">{formatLimit(plan.maxProjects)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Members</dt>
                    <dd className="font-medium tabular-nums">{formatLimit(plan.maxMembers)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">Max file size</dt>
                    <dd className="font-medium tabular-nums">{plan.maxFileSizeBytes > 0 ? formatBytes(plan.maxFileSizeBytes) : 'No limit'}</dd>
                  </div>
                </dl>
                <ul className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2" aria-label="Features">
                  {FEATURE_FLAGS.map((flag) => {
                    const on = plan.features[flag] !== false;
                    return (
                      <li key={flag} className={on ? 'flex items-center gap-1.5' : 'flex items-center gap-1.5 text-muted-foreground line-through'}>
                        {on ? <Check className="size-3.5 text-success" aria-label="Included" /> : <X className="size-3.5" aria-label="Not included" />}
                        {FEATURE_LABELS[flag].label}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
              <CardFooter className="mt-auto border-t text-sm text-muted-foreground">
                {plan.organizationCount === 0 ? 'No organizations' : `${formatNumber(plan.organizationCount)} organization${plan.organizationCount === 1 ? '' : 's'}`}
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      <PlanDialog plan={editing} onOpenChange={(open) => !open && setEditing(null)} />
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`Delete plan ${deleteTarget?.name ?? ''}?`}
        description="The plan is removed permanently. Organizations are not affected because none use it."
        confirmLabel="Delete plan"
        confirmText={deleteTarget?.code}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await remove.mutateAsync(deleteTarget.id);
          toast.success(`Plan ${deleteTarget.name} deleted`);
        }}
      />
    </div>
  );
}

function DeleteItem({ plan, onSelect }: { plan: PlanDto; onSelect: () => void }) {
  const reason =
    plan.organizationCount > 0
      ? `Used by ${formatNumber(plan.organizationCount)} organization${plan.organizationCount === 1 ? '' : 's'} — move them to another plan first`
      : plan.isDefault
        ? 'This is the default plan — make another plan the default first'
        : null;
  if (!reason) {
    return (
      <DropdownMenuItem variant="destructive" onSelect={onSelect}>
        <Trash2 /> Delete…
      </DropdownMenuItem>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div>
          <DropdownMenuItem variant="destructive" disabled>
            <Trash2 /> Delete…
          </DropdownMenuItem>
        </div>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-56">
        {reason}
      </TooltipContent>
    </Tooltip>
  );
}

// =================================================================================================
// Create / edit
// =================================================================================================

const featureSchema = z.object(Object.fromEntries(FEATURE_FLAGS.map((f) => [f, z.boolean()])) as Record<FeatureFlag, z.ZodBoolean>);

const nonNegative = (message: string, integer = false) =>
  z
    .string()
    .trim()
    .refine((v) => isNumericString(v, { min: 0, integer }), message);

const schema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, '2–40 lowercase letters, digits, - or _'),
    name: z.string().trim().min(1, 'Name is required').max(80),
    description: z.string().trim().max(500),
    storageGb: nonNegative('Enter a size in GB ≥ 0 (0 = unlimited)'),
    bandwidthGb: nonNegative('Enter a size in GB ≥ 0 (0 = unlimited)'),
    maxProjects: nonNegative('Enter a whole number ≥ 0 (0 = unlimited)', true),
    maxMembers: nonNegative('Enter a whole number ≥ 0 (0 = unlimited)', true),
    maxFileSizeMb: nonNegative('Enter a size in MB ≥ 0 (0 = no limit)'),
    price: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d+(\.\d{1,2})?$/.test(v), 'Enter an amount like 19 or 19.99, or leave empty'),
    currency: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[A-Za-z]{3}$/.test(v), 'Use a 3-letter ISO code, e.g. USD'),
    isDefault: z.boolean(),
    active: z.boolean(),
    features: featureSchema,
  })
  .superRefine((v, ctx) => {
    if (v.price !== '' && v.currency === '') ctx.addIssue({ code: 'custom', path: ['currency'], message: 'Currency is required when a price is set' });
  });
type FormValues = z.infer<typeof schema>;

const allFeatures = (value: boolean) => Object.fromEntries(FEATURE_FLAGS.map((f) => [f, value])) as Record<FeatureFlag, boolean>;

function toForm(plan: PlanDto | null): FormValues {
  if (!plan) {
    return {
      code: '',
      name: '',
      description: '',
      storageGb: '10',
      bandwidthGb: '0',
      maxProjects: '5',
      maxMembers: '10',
      maxFileSizeMb: '100',
      price: '',
      currency: '',
      isDefault: false,
      active: true,
      features: allFeatures(true),
    };
  }
  return {
    code: plan.code,
    name: plan.name,
    description: plan.description ?? '',
    storageGb: bytesToUnitString(plan.storageQuotaBytes, GIB),
    bandwidthGb: bytesToUnitString(plan.bandwidthQuotaBytes, GIB),
    maxProjects: String(plan.maxProjects),
    maxMembers: String(plan.maxMembers),
    maxFileSizeMb: bytesToUnitString(plan.maxFileSizeBytes, MIB),
    price: plan.priceMonthlyCents === null ? '' : (plan.priceMonthlyCents / 100).toFixed(2),
    currency: plan.currency ?? '',
    isDefault: plan.isDefault,
    active: plan.active,
    features: { ...allFeatures(false), ...Object.fromEntries(FEATURE_FLAGS.map((f) => [f, plan.features[f] !== false])) },
  };
}

function fromForm(v: FormValues, original: PlanDto | null): PlanInput {
  return {
    code: v.code,
    name: v.name,
    description: v.description === '' ? null : v.description,
    storageQuotaBytes: unitStringToBytes(v.storageGb, GIB),
    bandwidthQuotaBytes: unitStringToBytes(v.bandwidthGb, GIB),
    maxProjects: Number(v.maxProjects),
    maxMembers: Number(v.maxMembers),
    maxFileSizeBytes: unitStringToBytes(v.maxFileSizeMb, MIB),
    // Keep flags this UI does not know about.
    features: { ...(original?.features ?? {}), ...v.features },
    priceMonthlyCents: v.price === '' ? null : Math.round(Number(v.price) * 100),
    currency: v.currency === '' ? null : v.currency.toUpperCase(),
    isDefault: v.isDefault,
    active: v.active,
  };
}

function PlanDialog({ plan, onOpenChange }: { plan: PlanDto | 'new' | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={plan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {plan ? <PlanForm key={plan === 'new' ? 'new' : plan.id} plan={plan === 'new' ? null : plan} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PlanForm({ plan, onDone }: { plan: PlanDto | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(plan) });
  const isDefault = useWatch({ control: form.control, name: 'isDefault' });

  const save = useMutation({
    mutationFn: (body: PlanInput) => (plan ? api.patch<PlanDto>(`/admin/plans/${plan.id}`, body) : api.post<PlanDto>('/admin/plans', body)),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('plans') });
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('organizations') });
      toast.success(plan ? `Plan ${saved.name} updated` : `Plan ${saved.name} created`);
      onDone();
    },
    onError: (err) => toastError(err),
  });

  const textField = (name: 'storageGb' | 'bandwidthGb' | 'maxProjects' | 'maxMembers' | 'maxFileSizeMb', label: string, suffix: string | null, hint: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="relative">
            <FormControl>
              <Input inputMode="decimal" className={suffix ? 'pr-12' : undefined} {...field} />
            </FormControl>
            {suffix ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span> : null}
          </div>
          <FormDescription className="text-xs">{hint}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(fromForm(v, plan)))} className="grid gap-5">
        <DialogHeader>
          <DialogTitle>{plan ? `Edit ${plan.name}` : 'New plan'}</DialogTitle>
          <DialogDescription>
            {plan && plan.organizationCount > 0
              ? `Changes apply immediately to ${formatNumber(plan.organizationCount)} organization${plan.organizationCount === 1 ? '' : 's'} (except values they override).`
              : 'Quotas use 0 for unlimited.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input placeholder="Pro" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="code"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Code</FormLabel>
                <FormControl>
                  <Input className="font-mono" placeholder="pro" {...field} disabled={plan !== null} />
                </FormControl>
                <FormDescription className="text-xs">{plan ? 'The code cannot be changed.' : 'Stable identifier used by integrations.'}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Description</FormLabel>
              <FormControl>
                <Textarea rows={2} maxLength={500} placeholder="For growing teams" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Separator />
        <div className="grid gap-4 sm:grid-cols-3">
          {textField('storageGb', 'Storage', 'GB', '0 = unlimited')}
          {textField('bandwidthGb', 'Bandwidth / month', 'GB', '0 = unlimited')}
          {textField('maxFileSizeMb', 'Max file size', 'MB', '0 = no plan limit')}
          {textField('maxProjects', 'Max projects', null, '0 = unlimited')}
          {textField('maxMembers', 'Max members', null, '0 = unlimited')}
        </div>

        <Separator />
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">Features</legend>
          <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {FEATURE_FLAGS.map((flag) => (
              <FormField
                key={flag}
                control={form.control}
                name={`features.${flag}`}
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between gap-3 space-y-0">
                    <FormLabel className="font-normal">{FEATURE_LABELS[flag].label}</FormLabel>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Platform-wide feature switches (Settings → Features) still take precedence.</p>
        </fieldset>

        <Separator />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="price"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Monthly price</FormLabel>
                <FormControl>
                  <Input inputMode="decimal" placeholder="Not priced" {...field} />
                </FormControl>
                <FormDescription className="text-xs">Reserved for future billing; shown for reference only.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="currency"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Currency</FormLabel>
                <FormControl>
                  <Input className="uppercase" maxLength={3} placeholder="USD" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="active"
            render={({ field }) => (
              <FormItem className="flex flex-row items-start justify-between gap-3 rounded-md border p-3">
                <div className="space-y-1">
                  <FormLabel>Active</FormLabel>
                  <FormDescription className="text-xs">Inactive plans cannot be assigned to more organizations.</FormDescription>
                </div>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} disabled={isDefault} />
                </FormControl>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="isDefault"
            render={({ field }) => (
              <FormItem className="flex flex-row items-start justify-between gap-3 rounded-md border p-3">
                <div className="space-y-1">
                  <FormLabel>Default plan</FormLabel>
                  <FormDescription className="text-xs">Assigned to new organizations. Replaces the current default.</FormDescription>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={(checked) => {
                      field.onChange(checked);
                      if (checked) form.setValue('active', true, { shouldDirty: true });
                    }}
                  />
                </FormControl>
              </FormItem>
            )}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {plan ? 'Save plan' : 'Create plan'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
