'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Gauge, Pencil, Plus, RotateCcw } from 'lucide-react';
import { MAX_PAGE_SIZE, type Paginated } from '@cloudmedia/shared';
import type { AdminProjectDto, DefaultsSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { EnvironmentBadge } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatNumber } from '@/lib/utils';
import { isNumericString, ProjectPicker, TableCard, TableSkeletonRows, type PickedEntity } from './admin-shared';
import { useProjectPatch } from './project-edit-dialog';
import { SettingCard, SettingLoader, useSaveSetting, useSetting } from './settings/setting-shell';

/** Upper bound on pages fetched to find projects with a custom limit (200 per page). */
const MAX_SCAN_PAGES = 50;

const rate = z
  .string()
  .trim()
  .refine((v) => isNumericString(v, { min: 1, integer: true }), 'Enter a whole number ≥ 1');

const limitsSchema = z.object({
  apiRateLimitPerMinute: rate,
  authRateLimitPerMinute: rate,
  transformRateLimitPerMinute: rate,
});
type LimitsValues = z.infer<typeof limitsSchema>;

const toLimits = (v: DefaultsSetting): LimitsValues => ({
  apiRateLimitPerMinute: String(v.apiRateLimitPerMinute),
  authRateLimitPerMinute: String(v.authRateLimitPerMinute),
  transformRateLimitPerMinute: String(v.transformRateLimitPerMinute),
});

export function AdminLimits() {
  const defaults = useSetting<DefaultsSetting>('defaults');
  return (
    <div className="space-y-6">
      <PageHeader
        title="API limits"
        description="Platform rate limits and per-project overrides. Requests over the limit receive 429 with a Retry-After hint."
      />
      <SettingLoader query={defaults}>{(setting) => <PlatformLimitsForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>
      <ProjectOverrides defaultLimit={defaults.data?.value.apiRateLimitPerMinute ?? null} />
    </div>
  );
}

function RateField({ form, name, label, description }: { form: UseFormReturn<LimitsValues>; name: keyof LimitsValues; label: string; description: string }) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="relative">
            <FormControl>
              <Input inputMode="numeric" className="pr-20" {...field} />
            </FormControl>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">req / min</span>
          </div>
          <FormDescription className="text-xs">{description}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function PlatformLimitsForm({ setting }: { setting: SystemSettingDto<DefaultsSetting> }) {
  const save = useSaveSetting<DefaultsSetting>('defaults', 'Rate limits saved');
  const form = useForm<LimitsValues>({ resolver: zodResolver(limitsSchema), defaultValues: toLimits(setting.value) });

  const onSubmit = async (v: LimitsValues) => {
    try {
      // PUT replaces the whole `defaults` value: merge the edited limits into the current one.
      const saved = await save.mutateAsync({
        ...setting.value,
        apiRateLimitPerMinute: Number(v.apiRateLimitPerMinute),
        authRateLimitPerMinute: Number(v.authRateLimitPerMinute),
        transformRateLimitPerMinute: Number(v.transformRateLimitPerMinute),
      });
      form.reset(toLimits(saved.value));
    } catch {
      /* toasted */
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingCard
          title={
            <span className="flex items-center gap-2">
              <Gauge className="size-4 text-muted-foreground" aria-hidden /> Platform limits
            </span>
          }
          description="Defaults for every API key, plus per-IP limits that protect sign-in and the rendering pipeline."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toLimits(setting.value))}
        >
          <div className="grid gap-4 md:grid-cols-3">
            <RateField form={form} name="apiRateLimitPerMinute" label="Per API key (default)" description="Used when neither the key nor its project sets a limit." />
            <RateField form={form} name="authRateLimitPerMinute" label="Auth endpoints (per IP)" description="Sign-in, registration, password reset and 2FA." />
            <RateField
              form={form}
              name="transformRateLimitPerMinute"
              label="Uncached transforms (per IP)"
              description="New derivatives rendered at the delivery origin. Cache hits are not limited."
            />
          </div>
        </SettingCard>
      </form>
    </Form>
  );
}

function ProjectOverrides({ defaultLimit }: { defaultLimit: number | null }) {
  // The API has no "custom limit" filter: scan every project page (200 per page) and keep overrides.
  const projects = useQuery({
    queryKey: qk.admin.section('limits-projects'),
    queryFn: async ({ signal }) => {
      const items: AdminProjectDto[] = [];
      let page = 1;
      let totalPages = 1;
      let total = 0;
      do {
        const res = await api.get<Paginated<AdminProjectDto>>('/admin/projects', { query: { page, pageSize: MAX_PAGE_SIZE }, signal });
        items.push(...res.items.filter((p) => p.apiRateLimitPerMinute !== null));
        totalPages = res.totalPages;
        total = res.total;
        page += 1;
      } while (page <= totalPages && page <= MAX_SCAN_PAGES);
      return { items, scanned: Math.min(total, MAX_SCAN_PAGES * MAX_PAGE_SIZE), total };
    },
  });

  const [editing, setEditing] = useState<{ id: string; name: string; current: number | null } | null>(null);
  const [picking, setPicking] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminProjectDto | null>(null);
  const patch = useProjectPatch();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Project overrides</CardTitle>
        <CardDescription>
          Projects whose API keys use a custom default limit
          {defaultLimit !== null ? ` instead of the platform's ${formatNumber(defaultLimit)} req/min` : ''}. Individual keys can still set their own limit.
        </CardDescription>
        <CardAction>
          <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
            <Plus className="size-4" /> Add override
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {projects.isError && !projects.data ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : projects.data && projects.data.items.length === 0 ? (
          <EmptyState
            icon={Gauge}
            title="No project overrides"
            description="Every project uses the platform default. Add an override for high-traffic customers or to throttle abusive ones."
            action={
              <Button variant="outline" onClick={() => setPicking(true)}>
                <Plus className="size-4" /> Add override
              </Button>
            }
          />
        ) : (
          <>
            <TableCard>
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead>Project</TableHead>
                    <TableHead>Environment</TableHead>
                    <TableHead>Organization</TableHead>
                    <TableHead className="text-right">Limit</TableHead>
                    <TableHead className="w-24">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!projects.data ? (
                    <TableSkeletonRows cols={5} rows={3} />
                  ) : (
                    projects.data.items.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <p className="font-medium">{p.name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{p.cloudName}</p>
                        </TableCell>
                        <TableCell>
                          <EnvironmentBadge environment={p.environment} />
                        </TableCell>
                        <TableCell className="max-w-[14rem] truncate">{p.organization.name}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{formatNumber(p.apiRateLimitPerMinute)} / min</TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Edit limit for ${p.name}`}
                              onClick={() => setEditing({ id: p.id, name: p.name, current: p.apiRateLimitPerMinute })}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button variant="ghost" size="icon-sm" aria-label={`Reset ${p.name} to the platform default`} onClick={() => setResetTarget(p)}>
                              <RotateCcw className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableCard>
            {projects.data && projects.data.scanned < projects.data.total ? (
              <Alert variant="info" className="mt-3">
                <AlertDescription>
                  Only the first {formatNumber(projects.data.scanned)} of {formatNumber(projects.data.total)} projects were scanned. Use the{' '}
                  <Link href="/admin/projects" className="font-medium text-primary hover:underline">
                    projects list
                  </Link>{' '}
                  to review the rest.
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        )}
      </CardContent>

      <PickProjectDialog
        open={picking}
        onOpenChange={setPicking}
        onPick={(project) => {
          setPicking(false);
          setEditing({ id: project.id, name: project.label, current: null });
        }}
      />
      <RateLimitDialog
        target={editing}
        defaultLimit={defaultLimit}
        onOpenChange={(open) => !open && setEditing(null)}
        onSave={async (value) => {
          if (!editing) return;
          await patch.mutateAsync({ id: editing.id, body: { apiRateLimitPerMinute: value } });
          toast.success(value === null ? `${editing.name} now uses the platform default` : `Limit for ${editing.name} set to ${formatNumber(value)}/min`);
        }}
      />
      <ConfirmDialog
        open={resetTarget !== null}
        onOpenChange={(open) => !open && setResetTarget(null)}
        title={`Reset ${resetTarget?.name ?? 'project'} to the platform default?`}
        description={defaultLimit !== null ? `Its API keys will be limited to ${formatNumber(defaultLimit)} requests per minute unless a key sets its own limit.` : undefined}
        confirmLabel="Reset to default"
        destructive={false}
        onConfirm={async () => {
          if (!resetTarget) return;
          await patch.mutateAsync({ id: resetTarget.id, body: { apiRateLimitPerMinute: null } });
          toast.success(`${resetTarget.name} now uses the platform default`);
        }}
      />
    </Card>
  );
}

function PickProjectDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (p: PickedEntity) => void }) {
  const [value, setValue] = useState<PickedEntity | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setValue(null);
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a project override</DialogTitle>
          <DialogDescription>Choose the project whose API keys should get a custom default rate limit.</DialogDescription>
        </DialogHeader>
        <ProjectPicker value={value} onChange={setValue} className="sm:w-full" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!value} onClick={() => value && onPick(value)}>
            Continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const limitSchema = z.object({
  limit: z
    .string()
    .trim()
    .refine((v) => v === '' || isNumericString(v, { min: 1, max: 100_000, integer: true }), 'Enter a whole number between 1 and 100,000, or leave empty for the platform default'),
});

function RateLimitDialog({
  target,
  defaultLimit,
  onOpenChange,
  onSave,
}: {
  target: { id: string; name: string; current: number | null } | null;
  defaultLimit: number | null;
  onOpenChange: (open: boolean) => void;
  onSave: (value: number | null) => Promise<void>;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {target ? <RateLimitForm key={target.id} target={target} defaultLimit={defaultLimit} onCancel={() => onOpenChange(false)} onSave={onSave} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RateLimitForm({
  target,
  defaultLimit,
  onCancel,
  onSave,
}: {
  target: { id: string; name: string; current: number | null };
  defaultLimit: number | null;
  onCancel: () => void;
  onSave: (value: number | null) => Promise<void>;
}) {
  const form = useForm<z.infer<typeof limitSchema>>({
    resolver: zodResolver(limitSchema),
    defaultValues: { limit: target.current === null ? '' : String(target.current) },
  });
  const onSubmit = async (v: z.infer<typeof limitSchema>) => {
    try {
      await onSave(v.limit === '' ? null : Number(v.limit));
      onCancel();
    } catch {
      /* toasted by the mutation */
    }
  };
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>API rate limit for {target.name}</DialogTitle>
          <DialogDescription>Default limit for this project&apos;s API keys. Keys with their own limit are not affected.</DialogDescription>
        </DialogHeader>
        <FormField
          control={form.control}
          name="limit"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Requests per minute</FormLabel>
              <FormControl>
                <Input inputMode="numeric" autoFocus placeholder={defaultLimit !== null ? `Platform default (${defaultLimit})` : 'Platform default'} {...field} />
              </FormControl>
              <FormDescription className="text-xs">Leave empty to use the platform default.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            Save limit
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
