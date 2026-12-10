'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Ban, Download, KeyRound, Link2, Plus, Share2 } from 'lucide-react';
import type { AssetDto, ShareLinkDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api/client';
import type { CreateShareLinkBody } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { isDeliverable, SHARE_EXPIRY_PRESETS } from './asset-utils';
import { useAssetProject } from './use-asset';

type ShareState = 'active' | 'revoked' | 'expired' | 'exhausted';

function shareState(link: ShareLinkDto, now: number): ShareState {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && Date.parse(link.expiresAt) <= now) return 'expired';
  if (link.maxDownloads !== null && link.downloadCount >= link.maxDownloads) return 'exhausted';
  return 'active';
}

const STATE_BADGE: Record<ShareState, { label: string; variant: 'success' | 'secondary' | 'muted' | 'warning' }> = {
  active: { label: 'Active', variant: 'success' },
  revoked: { label: 'Revoked', variant: 'secondary' },
  expired: { label: 'Expired', variant: 'muted' },
  exhausted: { label: 'Limit reached', variant: 'warning' },
};

/** The server only returns the full token once; listed links end with an ellipsis. */
function isFullUrl(url: string): boolean {
  return !url.endsWith('…') && !url.endsWith('...');
}

export function ShareLinksCard({ asset }: { asset: AssetDto }) {
  const { can } = useAssetProject(asset);
  const canShare = can('assets:publish');
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ShareLinkDto | null>(null);
  const [now] = useState(() => Date.now());
  const shares = useQuery({
    queryKey: qk.assets.sub(asset.id, 'shares'),
    queryFn: ({ signal }) => api.get<ShareLinkDto[]>(`/assets/${asset.id}/shares`, { signal }),
  });

  const revoke = async (link: ShareLinkDto) => {
    try {
      await api.delete(`/shares/${link.id}`);
      toast.success('Share link revoked');
      void queryClient.invalidateQueries({ queryKey: qk.assets.sub(asset.id, 'shares') });
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const createDisabled = !isDeliverable(asset);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Share2 className="size-4" aria-hidden /> Share links
        </CardTitle>
        <CardDescription>Revocable links with optional expiry, download limit and password. They work for private assets too.</CardDescription>
        {canShare ? (
          <CardAction>
            <Button size="sm" onClick={() => setCreating(true)} disabled={createDisabled} title={createDisabled ? 'Only ready assets can be shared' : undefined}>
              <Plus /> New link
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {shares.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : shares.isError ? (
          <ErrorState compact error={shares.error} onRetry={() => void shares.refetch()} />
        ) : !shares.data.length ? (
          <EmptyState
            icon={Link2}
            title="No share links yet"
            description="Create a link to share this file with people outside your organization."
            action={
              canShare && !createDisabled ? (
                <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                  <Plus /> Create share link
                </Button>
              ) : undefined
            }
            className="py-8"
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {shares.data.map((link) => {
              const state = shareState(link, now);
              const badge = STATE_BADGE[state];
              return (
                <li key={link.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-mono text-xs" title={link.url}>
                        {link.url}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {link.passwordProtected ? (
                        <Badge variant="outline">
                          <KeyRound /> Password
                        </Badge>
                      ) : null}
                      {!link.allowDownload ? <Badge variant="outline">View only</Badge> : null}
                    </div>
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span>Created {formatRelative(link.createdAt)}</span>
                      <span>{link.expiresAt ? `${state === 'expired' ? 'Expired' : 'Expires'} ${formatDateTime(link.expiresAt)}` : 'Never expires'}</span>
                      <span className="inline-flex items-center gap-1">
                        <Download className="size-3" aria-hidden />
                        {formatNumber(link.downloadCount)} / {link.maxDownloads === null ? '∞' : formatNumber(link.maxDownloads)} downloads
                      </span>
                      {link.revokedAt ? <span>Revoked {formatDateTime(link.revokedAt)}</span> : null}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {isFullUrl(link.url) ? <CopyButton value={link.url} size="icon-sm" /> : null}
                    {canShare && state !== 'revoked' ? (
                      <Button variant="outline" size="sm" onClick={() => setRevoking(link)}>
                        <Ban /> Revoke
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {shares.data?.some((l) => !isFullUrl(l.url)) ? (
          <p className="mt-2 text-xs text-muted-foreground">For security, the full link is shown only once, right after it is created.</p>
        ) : null}
      </CardContent>
      <CreateShareDialog asset={asset} open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this share link?"
        description="Anyone using the link immediately loses access. This cannot be undone."
        confirmLabel="Revoke link"
        onConfirm={() => (revoking ? revoke(revoking) : undefined)}
      />
    </Card>
  );
}

const shareSchema = z.object({
  expiry: z.enum(['1h', '24h', '7d', '30d', 'never']),
  maxDownloads: z
    .string()
    .trim()
    .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1_000_000), 'Enter a whole number from 1 to 1,000,000'),
  password: z.string().refine((v) => v === '' || (v.length >= 4 && v.length <= 128), 'Use 4 to 128 characters'),
  allowDownload: z.boolean(),
});
type ShareValues = z.infer<typeof shareSchema>;
const SHARE_DEFAULTS: ShareValues = { expiry: '7d', maxDownloads: '', password: '', allowDownload: true };

function CreateShareDialog({ asset, open, onOpenChange }: { asset: AssetDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<ShareLinkDto | null>(null);
  const form = useForm<ShareValues>({ resolver: zodResolver(shareSchema), defaultValues: SHARE_DEFAULTS });

  const create = useMutation({
    mutationFn: (values: ShareValues) => {
      const preset = SHARE_EXPIRY_PRESETS.find((p) => p.value === values.expiry);
      const body: CreateShareLinkBody = { allowDownload: values.allowDownload };
      if (preset?.seconds) body.expiresIn = preset.seconds;
      if (values.maxDownloads) body.maxDownloads = Number(values.maxDownloads);
      if (values.password) body.password = values.password;
      return api.post<ShareLinkDto>(`/assets/${asset.id}/share`, body);
    },
    onSuccess: (link) => {
      setCreated(link);
      toast.success('Share link created');
      void queryClient.invalidateQueries({ queryKey: qk.assets.sub(asset.id, 'shares') });
    },
    onError: (err) => toastError(err),
  });

  const handleOpenChange = (next: boolean) => {
    if (create.isPending) return;
    if (!next) {
      setCreated(null);
      form.reset(SHARE_DEFAULTS);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{created ? 'Share link created' : 'Create share link'}</DialogTitle>
          <DialogDescription>
            {created ? 'Copy the link now — it is not shown again.' : `Anyone with the link can open ${asset.filename}.`}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <Input readOnly value={created.url} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" className="font-mono text-xs" autoFocus />
              <CopyButton value={created.url} size="icon" />
            </div>
            <Alert variant="info">
              <Link2 />
              <AlertTitle>Link details</AlertTitle>
              <AlertDescription>
                {created.expiresAt ? `Expires ${formatDateTime(created.expiresAt)}` : 'Never expires'} ·{' '}
                {created.maxDownloads === null ? 'unlimited downloads' : `${formatNumber(created.maxDownloads)} downloads max`}
                {created.passwordProtected ? ' · password protected' : ''}
                {created.allowDownload ? '' : ' · view only'}
              </AlertDescription>
            </Alert>
          </div>
        ) : (
          <Form {...form}>
            <form id="create-share-form" className="space-y-4" onSubmit={form.handleSubmit((v) => create.mutate(v))} noValidate>
              <FormField
                control={form.control}
                name="expiry"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Expires after</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {SHARE_EXPIRY_PRESETS.map((p) => (
                          <SelectItem key={p.value} value={p.value}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="maxDownloads"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Maximum downloads</FormLabel>
                    <FormControl>
                      <Input inputMode="numeric" placeholder="Unlimited" autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Password (optional)</FormLabel>
                    <FormControl>
                      <Input type="password" autoComplete="new-password" placeholder="No password" {...field} />
                    </FormControl>
                    <FormDescription>Recipients must enter it before viewing.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="allowDownload"
                render={({ field }) => (
                  <FormItem className="flex items-center justify-between gap-4 rounded-lg border p-3">
                    <div className="space-y-0.5">
                      <FormLabel>Allow download</FormLabel>
                      <FormDescription>When off, recipients can only view the file in the browser.</FormDescription>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </form>
          </Form>
        )}
        <DialogFooter>
          {created ? (
            <Button onClick={() => handleOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={create.isPending}>
                Cancel
              </Button>
              <Button type="submit" form="create-share-form" loading={create.isPending}>
                Create link
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
