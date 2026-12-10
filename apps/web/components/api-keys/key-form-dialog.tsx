'use client';

import { useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { API_KEY_SCOPES, DEFAULT_API_KEY_SCOPES, type ApiKeyDto, type ApiKeyScope, type ApiKeyWithSecretDto } from '@cloudmedia/shared';
import { EXPIRY_OPTIONS, SCOPE_DESCRIPTIONS, expiryToIso, isIpOrCidr, parseIpList, type ExpiryChoice } from '@/components/api-keys/key-utils';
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
import { formatDateTime } from '@/lib/utils';

const schema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(80, 'At most 80 characters'),
    scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, 'Select at least one scope'),
    allowedIps: z.string(),
    rateLimit: z.string().trim(),
    expiry: z.enum(['keep', 'never', '30d', '90d', '1y', 'custom']),
    customDate: z.string(),
  })
  .superRefine((v, ctx) => {
    const ips = parseIpList(v.allowedIps);
    const invalid = ips.filter((ip) => !isIpOrCidr(ip));
    if (invalid.length) ctx.addIssue({ code: 'custom', path: ['allowedIps'], message: `Not an IP address or CIDR range: ${invalid.slice(0, 3).join(', ')}` });
    else if (ips.length > 100) ctx.addIssue({ code: 'custom', path: ['allowedIps'], message: 'At most 100 entries' });
    if (v.rateLimit !== '') {
      const n = Number(v.rateLimit);
      if (!Number.isInteger(n) || n < 1 || n > 100_000) ctx.addIssue({ code: 'custom', path: ['rateLimit'], message: 'A whole number between 1 and 100,000' });
    }
    if (v.expiry === 'custom') {
      const date = v.customDate ? new Date(`${v.customDate}T23:59:59`) : null;
      if (!date || Number.isNaN(date.getTime())) ctx.addIssue({ code: 'custom', path: ['customDate'], message: 'Pick an expiry date' });
      else if (date.getTime() <= Date.now()) ctx.addIssue({ code: 'custom', path: ['customDate'], message: 'The date must be in the future' });
    }
  });
type FormValues = z.infer<typeof schema>;

/** Body of POST /keys (plus projectId) and PATCH /keys/:id (ApiKeyFieldsDto in credentials.controller.ts). */
interface ApiKeyFields {
  name?: string;
  scopes?: ApiKeyScope[];
  allowedIps?: string[];
  rateLimitPerMinute?: number | null;
  expiresAt?: string | null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
}

export function KeyFormDialog({
  open,
  onOpenChange,
  projectId,
  apiKey,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** null → create */
  apiKey: ApiKeyDto | null;
  onCreated: (key: ApiKeyWithSecretDto) => void;
}) {
  const queryClient = useQueryClient();
  const values = useMemo<FormValues>(
    () => ({
      name: apiKey?.name ?? '',
      scopes: apiKey ? apiKey.scopes : [...DEFAULT_API_KEY_SCOPES],
      allowedIps: apiKey ? apiKey.allowedIps.join('\n') : '',
      rateLimit: apiKey?.rateLimitPerMinute ? String(apiKey.rateLimitPerMinute) : '',
      expiry: apiKey ? 'keep' : 'never',
      customDate: '',
    }),
    [apiKey],
  );
  const form = useForm<FormValues>({ resolver: zodResolver(schema), values });
  const { register, control, handleSubmit, formState, watch, reset } = form;
  const errors = formState.errors;
  const expiry = watch('expiry');

  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const fields: ApiKeyFields = {
        name: v.name.trim(),
        scopes: API_KEY_SCOPES.filter((s) => v.scopes.includes(s)),
        allowedIps: parseIpList(v.allowedIps),
        rateLimitPerMinute: v.rateLimit === '' ? null : Number(v.rateLimit),
        expiresAt: expiryToIso(v.expiry as ExpiryChoice, v.customDate),
      };
      if (!apiKey) {
        return { created: await api.post<ApiKeyWithSecretDto>('/keys', { projectId, ...fields }, { projectId }) };
      }
      // PATCH only what changed.
      const patch: ApiKeyFields = {};
      if (fields.name !== apiKey.name) patch.name = fields.name;
      if (!sameList(fields.scopes ?? [], apiKey.scopes)) patch.scopes = fields.scopes;
      if (!sameList(fields.allowedIps ?? [], apiKey.allowedIps)) patch.allowedIps = fields.allowedIps;
      if (fields.rateLimitPerMinute !== apiKey.rateLimitPerMinute) patch.rateLimitPerMinute = fields.rateLimitPerMinute;
      if (fields.expiresAt !== undefined) patch.expiresAt = fields.expiresAt;
      if (Object.keys(patch).length === 0) return { created: null, unchanged: true };
      await api.patch<ApiKeyDto>(`/keys/${apiKey.id}`, patch, { projectId });
      return { created: null };
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: qk.keys.all(projectId) });
      onOpenChange(false);
      reset(values);
      if (result.created) onCreated(result.created);
      else toast.success('unchanged' in result ? 'No changes to save' : 'API key updated');
    },
    onError: (err) => toastError(err),
  });

  const close = (next: boolean) => {
    if (save.isPending) return;
    if (!next) reset(values);
    onOpenChange(next);
  };

  const tomorrow = format(new Date(Date.now() + 86_400_000), 'yyyy-MM-dd');

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{apiKey ? `Edit “${apiKey.name}”` : 'Create API key'}</DialogTitle>
          <DialogDescription>
            {apiKey
              ? 'Changes apply immediately to every client using this key.'
              : 'API keys authenticate server-to-server requests to this project. The secret is shown only once.'}
          </DialogDescription>
        </DialogHeader>

        <form id="api-key-form" className="space-y-6" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
          <div className="space-y-2">
            <Label htmlFor="key-name">Name</Label>
            <Input id="key-name" placeholder="Production backend" aria-invalid={!!errors.name} {...register('name')} />
            {errors.name ? <p className="text-sm text-destructive">{errors.name.message}</p> : null}
          </div>

          <Controller
            control={control}
            name="scopes"
            render={({ field }) => {
              const selected = new Set<ApiKeyScope>(field.value);
              const allState = selected.size === 0 ? false : selected.size === API_KEY_SCOPES.length ? true : 'indeterminate';
              const set = (next: Set<ApiKeyScope>) => field.onChange(API_KEY_SCOPES.filter((s) => next.has(s)));
              return (
                <div role="group" aria-labelledby="key-scopes-label" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p id="key-scopes-label" className="text-sm font-medium">
                      Scopes
                    </p>
                    <div className="flex items-center gap-3">
                      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => set(new Set(DEFAULT_API_KEY_SCOPES))}>
                        Reset to defaults
                      </Button>
                      <div className="flex items-center gap-2">
                        <Checkbox id="key-scopes-all" checked={allState} onCheckedChange={(v) => set(v === true ? new Set(API_KEY_SCOPES) : new Set())} />
                        <Label htmlFor="key-scopes-all" className="font-normal">
                          Select all
                        </Label>
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                    {API_KEY_SCOPES.map((scope) => {
                      const id = `scope-${scope.replace(':', '-')}`;
                      return (
                        <div key={scope} className="flex items-start gap-2.5">
                          <Checkbox
                            id={id}
                            className="mt-0.5"
                            checked={selected.has(scope)}
                            onCheckedChange={(v) => {
                              const next = new Set(selected);
                              if (v === true) next.add(scope);
                              else next.delete(scope);
                              set(next);
                            }}
                          />
                          <Label htmlFor={id} className="block space-y-0.5 font-normal leading-snug">
                            <span className="block font-mono text-xs font-medium">{scope}</span>
                            <span className="block text-xs text-muted-foreground">{SCOPE_DESCRIPTIONS[scope]}</span>
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                  {errors.scopes ? <p className="text-sm text-destructive">{errors.scopes.message}</p> : null}
                </div>
              );
            }}
          />

          <Separator />

          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="key-ips">
                IP allowlist <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="key-ips"
                rows={3}
                className="font-mono text-xs md:text-xs"
                placeholder={'203.0.113.10\n10.0.0.0/8\n2001:db8::/32'}
                aria-invalid={!!errors.allowedIps}
                {...register('allowedIps')}
              />
              {errors.allowedIps ? (
                <p className="text-sm text-destructive">{errors.allowedIps.message}</p>
              ) : (
                <p className="text-xs text-muted-foreground">One IPv4/IPv6 address or CIDR range per line. Empty = requests from any address.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="key-rate">
                Rate limit <span className="font-normal text-muted-foreground">(requests / minute)</span>
              </Label>
              <Input id="key-rate" type="number" inputMode="numeric" min={1} max={100000} placeholder="Platform default" className="tabular-nums" aria-invalid={!!errors.rateLimit} {...register('rateLimit')} />
              {errors.rateLimit ? <p className="text-sm text-destructive">{errors.rateLimit.message}</p> : <p className="text-xs text-muted-foreground">1 – 100,000. Empty uses the platform default.</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="key-expiry">Expires</Label>
              <Controller
                control={control}
                name="expiry"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="key-expiry" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {apiKey ? (
                        <SelectItem value="keep">Keep current ({apiKey.expiresAt ? formatDateTime(apiKey.expiresAt) : 'never'})</SelectItem>
                      ) : null}
                      {EXPIRY_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              {expiry === 'custom' ? (
                <>
                  <Input type="date" min={tomorrow} aria-label="Expiry date" aria-invalid={!!errors.customDate} {...register('customDate')} />
                  {errors.customDate ? <p className="text-sm text-destructive">{errors.customDate.message}</p> : null}
                </>
              ) : null}
            </div>
          </div>
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="api-key-form" loading={save.isPending}>
            {apiKey ? 'Save changes' : 'Create key'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
