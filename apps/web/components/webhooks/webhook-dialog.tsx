'use client';

import { useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { WEBHOOK_EVENTS, type WebhookDto, type WebhookEvent } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api/client';
import type { WebhookWithSecretDto } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';

export const EVENT_DESCRIPTIONS: Record<WebhookEvent, string> = {
  'asset.uploaded': 'A file was uploaded (processing may still be running)',
  'asset.processed': 'Processing finished: metadata, derivatives and AI results are available',
  'asset.updated': 'Metadata, tags, access or public ID changed',
  'asset.deleted': 'An asset was moved to the recycle bin',
  'asset.restored': 'An asset was restored from the recycle bin',
  'asset.purged': 'An asset was permanently deleted',
  'asset.published': 'An asset became publicly accessible',
  'asset.unpublished': 'An asset was made private and purged from caches',
  'asset.quarantined': 'The malware scanner quarantined an upload',
  'job.completed': 'A processing job completed',
  'job.failed': 'A processing job failed after all retries',
  'quota.warning': 'Storage or bandwidth usage crossed a warning threshold',
};

const EVENT_GROUPS = (() => {
  const groups = new Map<string, WebhookEvent[]>();
  for (const event of WEBHOOK_EVENTS) {
    const prefix = event.split('.')[0] ?? event;
    groups.set(prefix, [...(groups.get(prefix) ?? []), event]);
  }
  return [...groups.entries()];
})();

const GROUP_LABELS: Record<string, string> = { asset: 'Assets', job: 'Jobs', quota: 'Quotas' };

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname;
  } catch {
    return false;
  }
}

const schema = z.object({
  name: z.string().trim().max(80, 'At most 80 characters'),
  url: z
    .string()
    .trim()
    .min(1, 'Enter the endpoint URL')
    .max(2048, 'At most 2048 characters')
    .refine(isHttpsUrl, 'Enter a valid https:// URL'),
  events: z.array(z.string()).min(1, 'Select at least one event'),
  active: z.boolean(),
});
type FormValues = z.infer<typeof schema>;

export function WebhookDialog({
  open,
  onOpenChange,
  projectId,
  webhook,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** null → create */
  webhook: WebhookDto | null;
  onCreated: (created: WebhookWithSecretDto) => void;
}) {
  const queryClient = useQueryClient();
  const values = useMemo<FormValues>(
    () => ({ name: webhook?.name ?? '', url: webhook?.url ?? '', events: webhook?.events ?? [], active: webhook?.active ?? true }),
    [webhook],
  );
  const form = useForm<FormValues>({ resolver: zodResolver(schema), values });
  const { register, control, handleSubmit, formState, reset } = form;
  const errors = formState.errors;

  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const body = { name: v.name.trim() || null, url: v.url.trim(), events: v.events };
      if (webhook) {
        await api.patch<WebhookDto>(`/webhooks/${webhook.id}`, { ...body, active: v.active }, { projectId });
        return null;
      }
      return api.post<WebhookWithSecretDto>('/webhooks', { projectId, ...body, name: body.name ?? undefined }, { projectId });
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: qk.webhooks.all(projectId) });
      onOpenChange(false);
      reset(values);
      if (created) onCreated(created);
      else toast.success('Webhook updated');
    },
    onError: (err) => toastError(err),
  });

  const close = (next: boolean) => {
    if (save.isPending) return;
    if (!next) reset(values);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{webhook ? 'Edit webhook' : 'Add webhook endpoint'}</DialogTitle>
          <DialogDescription>
            Events are sent as signed <span className="font-mono">POST</span> JSON requests. Failed deliveries are retried with exponential backoff.
          </DialogDescription>
        </DialogHeader>
        <form id="webhook-form" className="space-y-5" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
          <div className="space-y-2">
            <Label htmlFor="webhook-url">Endpoint URL</Label>
            <Input
              id="webhook-url"
              type="url"
              inputMode="url"
              className="font-mono text-sm"
              placeholder="https://api.example.com/webhooks/cloudmedia"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!errors.url}
              {...register('url')}
            />
            {errors.url ? <p className="text-sm text-destructive">{errors.url.message}</p> : <p className="text-xs text-muted-foreground">Must be a public HTTPS endpoint.</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="webhook-name">
              Name <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input id="webhook-name" placeholder="Search index sync" aria-invalid={!!errors.name} {...register('name')} />
            {errors.name ? <p className="text-sm text-destructive">{errors.name.message}</p> : null}
          </div>
          <Controller
            control={control}
            name="events"
            render={({ field }) => {
              const selected = new Set(field.value);
              const allState = selected.size === 0 ? false : selected.size === WEBHOOK_EVENTS.length ? true : 'indeterminate';
              const set = (next: Set<string>) => field.onChange(WEBHOOK_EVENTS.filter((e) => next.has(e)));
              return (
                <div role="group" aria-labelledby="webhook-events-label" className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p id="webhook-events-label" className="text-sm font-medium">Events</p>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="webhook-all-events"
                        checked={allState}
                        onCheckedChange={(v) => set(v === true ? new Set(WEBHOOK_EVENTS) : new Set())}
                      />
                      <Label htmlFor="webhook-all-events" className="font-normal">
                        Select all
                      </Label>
                    </div>
                  </div>
                  <div className="max-h-72 space-y-4 overflow-y-auto rounded-lg border p-3">
                    {EVENT_GROUPS.map(([group, events]) => (
                      <div key={group} className="space-y-2">
                        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{GROUP_LABELS[group] ?? group}</p>
                        {events.map((event) => {
                          const id = `event-${event.replace('.', '-')}`;
                          return (
                            <div key={event} className="flex items-start gap-2.5">
                              <Checkbox
                                id={id}
                                className="mt-0.5"
                                checked={selected.has(event)}
                                onCheckedChange={(v) => {
                                  const next = new Set(selected);
                                  if (v === true) next.add(event);
                                  else next.delete(event);
                                  set(next);
                                }}
                              />
                              <Label htmlFor={id} className="block space-y-0.5 font-normal leading-snug">
                                <span className="block font-mono text-xs font-medium">{event}</span>
                                <span className="block text-xs text-muted-foreground">{EVENT_DESCRIPTIONS[event]}</span>
                              </Label>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  {errors.events ? <p className="text-sm text-destructive">{errors.events.message}</p> : null}
                </div>
              );
            }}
          />
          {webhook ? (
            <Controller
              control={control}
              name="active"
              render={({ field }) => (
                <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                  <div>
                    <Label htmlFor="webhook-active">Active</Label>
                    <p className="text-xs text-muted-foreground">Inactive endpoints receive no deliveries.</p>
                  </div>
                  <Switch id="webhook-active" checked={field.value} onCheckedChange={field.onChange} />
                </div>
              )}
            />
          ) : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="webhook-form" loading={save.isPending}>
            {webhook ? 'Save changes' : 'Add endpoint'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
