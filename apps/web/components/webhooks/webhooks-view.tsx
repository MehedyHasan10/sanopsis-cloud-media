'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, History, KeyRound, MoreHorizontal, Pencil, Plus, Send, Trash2, Webhook, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { Paginated, ProjectDto, WebhookDeliveryDto, WebhookDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { HttpStatusBadge } from '@/components/common/badges';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { SecretDialog } from '@/components/common/secret-dialog';
import { DeliveriesSheet, payloadEventId, type WebhookDeliveryDetail } from '@/components/webhooks/deliveries-sheet';
import { SignatureHelp } from '@/components/webhooks/signature-help';
import { WebhookDialog } from '@/components/webhooks/webhook-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import type { WebhookWithSecretDto } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatMs, formatRelative } from '@/lib/utils';

/**
 * CONTRACT-EXTENSION: POST /webhooks/:id/test → WebhookTestResult
 * The server queues a signed "webhook.test" event and answers 202 `{ queued: true, deliveryId }`
 * where `deliveryId` is the event id (payload.id of the resulting delivery). A delivery record
 * returned directly (as the body or under `delivery`) is also accepted.
 */
export type WebhookTestResult =
  | WebhookDeliveryDto
  | { delivery?: WebhookDeliveryDto | null; queued?: boolean; deliveryId?: string; message?: string }
  | null
  | undefined;

function isDelivery(value: unknown): value is WebhookDeliveryDto {
  return !!value && typeof value === 'object' && 'success' in value && 'event' in value && 'attempt' in value;
}

const TEST_POLL_ATTEMPTS = 8;
const TEST_POLL_INTERVAL_MS = 1500;

/** Polls the delivery log until the worker has recorded the delivery of the queued test event. */
async function waitForTestDelivery(webhookId: string, eventId: string, projectId: string): Promise<WebhookDeliveryDetail | null> {
  for (let attempt = 0; attempt < TEST_POLL_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, TEST_POLL_INTERVAL_MS));
    const page = await api.get<Paginated<WebhookDeliveryDetail>>(`/webhooks/${webhookId}/deliveries`, { query: { page: 1, pageSize: 10 }, projectId });
    const match = page.items.find((d) => payloadEventId(d.payload) === eventId);
    if (match) return match;
  }
  return null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

const TEST_TOAST = 'webhook-test';

function deliveryOf(result: WebhookTestResult): WebhookDeliveryDto | null {
  if (isDelivery(result)) return result;
  if (result && typeof result === 'object' && 'delivery' in result && isDelivery(result.delivery)) return result.delivery;
  return null;
}

export function WebhooksView() {
  return (
    <RequireProject permission="webhooks:manage">
      {({ projectId, project }) => <WebhooksContent key={projectId} projectId={projectId} project={project} />}
    </RequireProject>
  );
}

function WebhooksContent({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WebhookDto | null>(null);
  const [secret, setSecret] = useState<{ title: string; description: string; webhook: WebhookWithSecretDto } | null>(null);
  const [deliveriesFor, setDeliveriesFor] = useState<WebhookDto | null>(null);
  const [deleting, setDeleting] = useState<WebhookDto | null>(null);
  const [rotating, setRotating] = useState<WebhookDto | null>(null);
  const [testResult, setTestResult] = useState<{ webhook: WebhookDto; delivery: WebhookDeliveryDto } | null>(null);

  const query = useQuery({
    queryKey: qk.webhooks.all(projectId),
    queryFn: ({ signal }) => api.get<WebhookDto[]>('/webhooks', { query: { projectId }, projectId, signal }),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.webhooks.all(projectId) });

  const toggle = useMutation({
    mutationFn: (input: { webhook: WebhookDto; active: boolean }) => api.patch<WebhookDto>(`/webhooks/${input.webhook.id}`, { active: input.active }, { projectId }),
    onMutate: async ({ webhook, active }) => {
      await queryClient.cancelQueries({ queryKey: qk.webhooks.all(projectId) });
      const previous = queryClient.getQueryData<WebhookDto[]>(qk.webhooks.all(projectId));
      queryClient.setQueryData<WebhookDto[]>(qk.webhooks.all(projectId), (list) => list?.map((w) => (w.id === webhook.id ? { ...w, active } : w)));
      return { previous };
    },
    onError: (err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(qk.webhooks.all(projectId), context.previous);
      toastError(err);
    },
    onSuccess: (updated) => toast.success(updated.active ? 'Webhook enabled' : 'Webhook disabled'),
    onSettled: () => invalidate(),
  });

  const test = useMutation({
    mutationFn: async (webhook: WebhookDto): Promise<WebhookDeliveryDto | null> => {
      const result = await api.post<WebhookTestResult>(`/webhooks/${webhook.id}/test`, undefined, { projectId });
      const direct = deliveryOf(result);
      if (direct) return direct;
      const eventId = result && typeof result === 'object' && 'deliveryId' in result && typeof result.deliveryId === 'string' ? result.deliveryId : null;
      return eventId ? waitForTestDelivery(webhook.id, eventId, projectId) : null;
    },
    onMutate: () => {
      toast.loading('Sending test event…', { id: TEST_TOAST });
    },
    onSuccess: async (delivery, webhook) => {
      toast.dismiss(TEST_TOAST);
      await Promise.all([invalidate(), queryClient.invalidateQueries({ queryKey: qk.webhooks.deliveries(webhook.id).slice(0, 3) })]);
      if (delivery) setTestResult({ webhook, delivery });
      else toast.info('Test event queued', { description: 'The result is not available yet. Open the delivery log in a moment.' });
    },
    onError: (err) => {
      toast.dismiss(TEST_TOAST);
      toastError(err);
    },
  });

  const rotate = useMutation({
    mutationFn: (webhook: WebhookDto) => api.post<WebhookWithSecretDto>(`/webhooks/${webhook.id}/rotate-secret`, undefined, { projectId }),
    onSuccess: async (updated) => {
      await invalidate();
      setSecret({
        title: 'New signing secret',
        description: `Deliveries to ${updated.url} are now signed with this secret. Update your endpoint configuration.`,
        webhook: updated,
      });
    },
    onError: (err) => toastError(err),
  });

  const remove = useMutation({
    mutationFn: (webhook: WebhookDto) => api.delete(`/webhooks/${webhook.id}`, { projectId }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Webhook deleted');
    },
    onError: (err) => toastError(err),
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const webhooks = query.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="Webhooks"
        description={`Receive signed HTTP notifications when assets and jobs change in ${project.name}.`}
        actions={
          <Button onClick={openCreate}>
            <Plus className="size-4" /> Add endpoint
          </Button>
        }
      />

      {query.isPending ? (
        <Card className="gap-0 p-4">
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        </Card>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : webhooks.length === 0 ? (
        <EmptyState
          icon={Webhook}
          title="No webhook endpoints"
          description="Add an HTTPS endpoint to be notified about uploads, processing results, deletions, failed jobs and quota warnings."
          action={
            <Button onClick={openCreate}>
              <Plus className="size-4" /> Add endpoint
            </Button>
          }
        />
      ) : (
        <Card className="gap-0 overflow-hidden p-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">Endpoint</TableHead>
                <TableHead className="hidden md:table-cell">Events</TableHead>
                <TableHead>Active</TableHead>
                <TableHead className="hidden sm:table-cell">Last delivery</TableHead>
                <TableHead className="hidden lg:table-cell text-right">Failures</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {webhooks.map((w) => (
                <TableRow key={w.id} className="align-top">
                  <TableCell className="max-w-[18rem] pl-4">
                    <p className="truncate font-medium">{w.name || hostOf(w.url)}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground" title={w.url}>
                      {w.url}
                    </p>
                  </TableCell>
                  <TableCell className="hidden max-w-[20rem] md:table-cell">
                    <EventBadges events={w.events} />
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={w.active}
                      aria-label={w.active ? `Disable ${w.name ?? w.url}` : `Enable ${w.name ?? w.url}`}
                      disabled={toggle.isPending && toggle.variables?.webhook.id === w.id}
                      onCheckedChange={(active) => toggle.mutate({ webhook: w, active })}
                    />
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {w.lastDeliveryAt ? (
                      <div className="flex items-center gap-2">
                        <HttpStatusBadge status={w.lastStatusCode} />
                        <span className="text-xs text-muted-foreground" title={formatDateTime(w.lastDeliveryAt)}>
                          {formatRelative(w.lastDeliveryAt)}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Never</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">
                    {w.consecutiveFailures > 0 ? (
                      <Badge variant={w.consecutiveFailures >= 5 ? 'destructive' : 'warning'}>{w.consecutiveFailures}</Badge>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex justify-end gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="Delivery log" onClick={() => setDeliveriesFor(w)}>
                            <History className="size-4" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delivery log</TooltipContent>
                      </Tooltip>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${w.name ?? w.url}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={test.isPending} onSelect={() => test.mutate(w)}>
                            <Send className="size-4" /> Send test event
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setDeliveriesFor(w)}>
                            <History className="size-4" /> Delivery log
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setEditing(w);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="size-4" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setRotating(w)}>
                            <KeyRound className="size-4" /> Rotate secret
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(w)}>
                            <Trash2 className="size-4" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <SignatureHelp />

      <WebhookDialog
        key={editing?.id ?? 'new'}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectId={projectId}
        webhook={editing}
        onCreated={(created) =>
          setSecret({
            title: 'Webhook signing secret',
            description: `Use this secret to verify the X-CloudMedia-Signature header of deliveries to ${created.url}.`,
            webhook: created,
          })
        }
      />

      <SecretDialog
        open={secret !== null}
        onOpenChange={(open) => {
          if (!open) setSecret(null);
        }}
        title={secret?.title ?? ''}
        description={secret?.description}
        secrets={secret ? [{ label: 'Signing secret', value: secret.webhook.secret }] : []}
      />

      <DeliveriesSheet webhook={deliveriesFor} projectId={projectId} onOpenChange={(open) => !open && setDeliveriesFor(null)} />

      <ConfirmDialog
        open={rotating !== null}
        onOpenChange={(open) => {
          if (!open) setRotating(null);
        }}
        title="Rotate signing secret?"
        description={`A new secret is generated for ${rotating?.name ?? rotating?.url ?? 'this endpoint'}. Deliveries are signed with it from now on, so your endpoint must be updated to keep verifying signatures.`}
        confirmLabel="Rotate secret"
        destructive={false}
        onConfirm={async () => {
          if (rotating) await rotate.mutateAsync(rotating);
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete webhook?"
        description={`${deleting?.url ?? 'This endpoint'} will stop receiving events and its delivery log is deleted.`}
        confirmLabel="Delete webhook"
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting);
        }}
      />

      <TestResultDialog result={testResult} onOpenChange={(open) => !open && setTestResult(null)} onShowLog={(w) => setDeliveriesFor(w)} />
    </div>
  );
}

function EventBadges({ events, limit = 3 }: { events: string[]; limit?: number }) {
  const shown = events.slice(0, limit);
  const rest = events.slice(limit);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((e) => (
        <Badge key={e} variant="outline" className="font-mono">
          {e}
        </Badge>
      ))}
      {rest.length ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="muted" tabIndex={0}>
              +{rest.length} more
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs font-mono text-xs">{rest.join(', ')}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

function TestResultDialog({
  result,
  onOpenChange,
  onShowLog,
}: {
  result: { webhook: WebhookDto; delivery: WebhookDeliveryDto } | null;
  onOpenChange: (open: boolean) => void;
  onShowLog: (webhook: WebhookDto) => void;
}) {
  const d = result?.delivery;
  return (
    <Dialog open={result !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {d?.success ? <CheckCircle2 className="size-5 text-success" /> : <XCircle className="size-5 text-destructive" />}
            {d?.success ? 'Test event delivered' : 'Test delivery failed'}
          </DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">{result?.webhook.url}</DialogDescription>
        </DialogHeader>
        {d ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Event</dt>
            <dd className="font-mono text-xs">{d.event}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <HttpStatusBadge status={d.statusCode} />
            </dd>
            <dt className="text-muted-foreground">Duration</dt>
            <dd className="tabular-nums">{formatMs(d.durationMs)}</dd>
            <dt className="text-muted-foreground">Time</dt>
            <dd>{formatDateTime(d.createdAt)}</dd>
            {d.error ? (
              <>
                <dt className="text-muted-foreground">Error</dt>
                <dd className="wrap-break-word text-destructive">{d.error}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              if (result) onShowLog(result.webhook);
              onOpenChange(false);
            }}
          >
            View delivery log
          </Button>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
