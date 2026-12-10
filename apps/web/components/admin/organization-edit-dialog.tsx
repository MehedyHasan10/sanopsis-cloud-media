'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import type { AdminOrganizationDto, AdminOrganizationPatch, PlanDto } from '@/lib/api-contract-extensions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { bytesToUnitString, formatLimit, formatQuota, GIB, isNumericString, unitStringToBytes, UsageMeter } from './admin-shared';

const optionalNumber = (opts: { integer?: boolean }) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || isNumericString(v, { min: 0, integer: opts.integer }), opts.integer ? 'Enter a whole number ≥ 0, or leave empty' : 'Enter a number ≥ 0, or leave empty');

const schema = z
  .object({
    planId: z.string(),
    storageGb: optionalNumber({}),
    bandwidthGb: optionalNumber({}),
    maxProjects: optionalNumber({ integer: true }),
    suspended: z.boolean(),
    reason: z.string().trim().max(500),
  })
  .superRefine((v, ctx) => {
    if (v.suspended && v.reason.length < 3) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A suspension reason is required' });
  });

type FormValues = z.infer<typeof schema>;

export function usePlans() {
  return useQuery({
    queryKey: qk.admin.section('plans'),
    queryFn: ({ signal }) => api.get<PlanDto[]>('/admin/plans', { signal }),
    staleTime: 60_000,
  });
}

export function OrganizationEditDialog({
  organization,
  open,
  onOpenChange,
}: {
  organization: AdminOrganizationDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {organization ? <OrganizationEditForm key={organization.id} organization={organization} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function OrganizationEditForm({ organization, onDone }: { organization: AdminOrganizationDto; onDone: () => void }) {
  const plans = usePlans();
  const queryClient = useQueryClient();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      planId: organization.plan?.id ?? 'none',
      storageGb: bytesToUnitString(organization.overrides.storageQuotaBytes, GIB),
      bandwidthGb: bytesToUnitString(organization.overrides.bandwidthQuotaBytes, GIB),
      maxProjects: organization.overrides.maxProjects === null ? '' : String(organization.overrides.maxProjects),
      suspended: organization.suspended,
      reason: organization.suspendedReason ?? '',
    },
  });
  const planId = useWatch({ control: form.control, name: 'planId' });
  const suspended = useWatch({ control: form.control, name: 'suspended' });
  const selectedPlan = plans.data?.find((p) => p.id === planId) ?? null;

  const save = useMutation({
    mutationFn: (body: AdminOrganizationPatch) => api.patch<AdminOrganizationDto>(`/admin/organizations/${organization.id}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('organizations') });
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('storage') });
      toast.success(`${organization.name} updated`);
      onDone();
    },
    onError: (err) => toastError(err),
  });

  const onSubmit = (v: FormValues) => {
    const body: AdminOrganizationPatch = {
      planId: v.planId === 'none' ? null : v.planId,
      storageQuotaBytes: v.storageGb === '' ? null : unitStringToBytes(v.storageGb, GIB),
      bandwidthQuotaBytes: v.bandwidthGb === '' ? null : unitStringToBytes(v.bandwidthGb, GIB),
      maxProjects: v.maxProjects === '' ? null : Number(v.maxProjects),
    };
    if (v.suspended !== organization.suspended || (v.suspended && v.reason !== (organization.suspendedReason ?? ''))) {
      body.suspended = v.suspended;
      if (v.suspended) body.reason = v.reason;
    }
    save.mutate(body);
  };

  const inherit = (value: number | undefined, kind: 'bytes' | 'count') =>
    selectedPlan ? `Empty = inherit from plan (${kind === 'bytes' ? formatQuota(value ?? 0) : formatLimit(value ?? 0)}). 0 = unlimited.` : 'Empty = inherit from plan. 0 = unlimited.';

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>Edit {organization.name}</DialogTitle>
          <DialogDescription>
            Plan, quota overrides and suspension for <span className="font-mono">{organization.slug}</span>.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Storage</p>
            <UsageMeter used={organization.storageUsedBytes} quota={organization.storageQuotaBytes} label="Storage usage" />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Bandwidth this month</p>
            <UsageMeter used={organization.bandwidthUsedBytesThisMonth} quota={organization.bandwidthQuotaBytes} label="Bandwidth usage" />
          </div>
        </div>

        <FormField
          control={form.control}
          name="planId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Plan</FormLabel>
              <Select value={field.value} onValueChange={field.onChange} disabled={plans.isLoading}>
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={plans.isLoading ? 'Loading plans…' : 'Select a plan'} />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value="none">No plan (platform defaults)</SelectItem>
                  {(plans.data ?? []).map((plan) => (
                    <SelectItem key={plan.id} value={plan.id}>
                      {plan.name} <span className="text-muted-foreground">({plan.code})</span>
                      {!plan.active ? ' · inactive' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {plans.isError ? <p className="text-sm text-destructive">Plans could not be loaded; the current plan is kept unless you change it.</p> : null}
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            control={form.control}
            name="storageGb"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Storage quota (GB)</FormLabel>
                <FormControl>
                  <Input inputMode="decimal" placeholder="Inherit" {...field} />
                </FormControl>
                <FormDescription className="text-xs">{inherit(selectedPlan?.storageQuotaBytes, 'bytes')}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="bandwidthGb"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Bandwidth / month (GB)</FormLabel>
                <FormControl>
                  <Input inputMode="decimal" placeholder="Inherit" {...field} />
                </FormControl>
                <FormDescription className="text-xs">{inherit(selectedPlan?.bandwidthQuotaBytes, 'bytes')}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="maxProjects"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Max projects</FormLabel>
                <FormControl>
                  <Input inputMode="numeric" placeholder="Inherit" {...field} />
                </FormControl>
                <FormDescription className="text-xs">{inherit(selectedPlan?.maxProjects, 'count')}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <Separator />

        <FormField
          control={form.control}
          name="suspended"
          render={({ field }) => (
            <FormItem className="flex flex-row items-center justify-between gap-4">
              <div className="space-y-1">
                <FormLabel>Suspended</FormLabel>
                <FormDescription className="text-xs">Blocks dashboard access, uploads, API keys and delivery for every project.</FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        {suspended ? (
          <>
            {!organization.suspended ? (
              <Alert variant="destructive">
                <AlertDescription>
                  Suspending stops delivery of every asset of this organization ({organization.projectCount} projects, {organization.memberCount} members).
                </AlertDescription>
              </Alert>
            ) : null}
            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Suspension reason</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={500} placeholder="e.g. Terms of service violation (ticket #1234)" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save changes
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
