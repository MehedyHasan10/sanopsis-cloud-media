'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import type { AdminProjectDto, AdminProjectPatch } from '@/lib/api-contract-extensions';
import { EnvironmentBadge } from '@/components/common/badges';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { bytesToUnitString, GIB, isNumericString, MIB, unitStringToBytes, UsageMeter } from './admin-shared';

const requiredNumber = (message: string, integer = false) => z.string().trim().refine((v) => isNumericString(v, { min: 0, integer }), message);

const schema = z
  .object({
    storageGb: requiredNumber('Enter a number ≥ 0 (0 = unlimited)'),
    bandwidthGb: requiredNumber('Enter a number ≥ 0 (0 = unlimited)'),
    maxFileSizeMb: z
      .string()
      .trim()
      .refine((v) => isNumericString(v, { min: 0.01 }), 'Enter a size of at least 0.01 MB'),
    rateLimit: z
      .string()
      .trim()
      .refine((v) => v === '' || isNumericString(v, { min: 1, max: 100_000, integer: true }), 'Enter a whole number between 1 and 100,000, or leave empty for the platform default'),
    suspended: z.boolean(),
    reason: z.string().trim().max(500),
  })
  .superRefine((v, ctx) => {
    if (v.suspended && v.reason.length < 3) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A suspension reason is required' });
  });

type FormValues = z.infer<typeof schema>;

export function useProjectPatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AdminProjectPatch }) => api.patch<AdminProjectDto>(`/admin/projects/${id}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('projects') });
      void queryClient.invalidateQueries({ queryKey: qk.admin.section('limits-projects') });
    },
    onError: (err) => toastError(err),
  });
}

export function ProjectEditDialog({
  project,
  open,
  onOpenChange,
}: {
  project: AdminProjectDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {project ? <ProjectEditForm key={project.id} project={project} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ProjectEditForm({ project, onDone }: { project: AdminProjectDto; onDone: () => void }) {
  const patch = useProjectPatch();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      storageGb: bytesToUnitString(project.storageQuotaBytes, GIB),
      bandwidthGb: bytesToUnitString(project.bandwidthQuotaBytes, GIB),
      maxFileSizeMb: bytesToUnitString(project.maxFileSizeBytes, MIB),
      rateLimit: project.apiRateLimitPerMinute === null ? '' : String(project.apiRateLimitPerMinute),
      suspended: project.suspended,
      reason: project.suspendedReason ?? '',
    },
  });
  const suspended = useWatch({ control: form.control, name: 'suspended' });

  const onSubmit = async (v: FormValues) => {
    const body: AdminProjectPatch = {
      storageQuotaBytes: unitStringToBytes(v.storageGb, GIB),
      bandwidthQuotaBytes: unitStringToBytes(v.bandwidthGb, GIB),
      maxFileSizeBytes: unitStringToBytes(v.maxFileSizeMb, MIB),
      apiRateLimitPerMinute: v.rateLimit === '' ? null : Number(v.rateLimit),
    };
    if (v.suspended !== project.suspended || (v.suspended && v.reason !== (project.suspendedReason ?? ''))) {
      body.suspended = v.suspended;
      if (v.suspended) body.reason = v.reason;
    }
    try {
      await patch.mutateAsync({ id: project.id, body });
      toast.success(`${project.name} updated`);
      onDone();
    } catch {
      /* toasted by the mutation */
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Edit {project.name} <EnvironmentBadge environment={project.environment} short />
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono">{project.cloudName}</span> · {project.organization.name}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Storage</p>
            <UsageMeter used={project.storageUsedBytes} quota={project.storageQuotaBytes} label="Storage usage" />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Bandwidth this month</p>
            <UsageMeter used={project.bandwidthUsedBytesThisMonth} quota={project.bandwidthQuotaBytes} label="Bandwidth usage" />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="storageGb"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Storage quota (GB)</FormLabel>
                <FormControl>
                  <Input inputMode="decimal" {...field} />
                </FormControl>
                <FormDescription className="text-xs">0 = unlimited (still bounded by the organization quota).</FormDescription>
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
                  <Input inputMode="decimal" {...field} />
                </FormControl>
                <FormDescription className="text-xs">0 = unlimited.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="maxFileSizeMb"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Max file size (MB)</FormLabel>
                <FormControl>
                  <Input inputMode="decimal" {...field} />
                </FormControl>
                <FormDescription className="text-xs">Per upload; capped by the server upload limit.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="rateLimit"
            render={({ field }) => (
              <FormItem>
                <FormLabel>API rate limit (requests / min)</FormLabel>
                <FormControl>
                  <Input inputMode="numeric" placeholder="Platform default" {...field} />
                </FormControl>
                <FormDescription className="text-xs">Default per-key limit for this project. Empty = platform default.</FormDescription>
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
                <FormDescription className="text-xs">Blocks uploads, API keys and delivery for this project.</FormDescription>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
        {suspended ? (
          <>
            {!project.suspended ? (
              <Alert variant="destructive">
                <AlertDescription>All {project.assetCount} assets of this project stop being delivered while it is suspended.</AlertDescription>
              </Alert>
            ) : null}
            <FormField
              control={form.control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Suspension reason</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={500} placeholder="e.g. Hosting malware (abuse report #42)" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone} disabled={patch.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={patch.isPending}>
            Save changes
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
