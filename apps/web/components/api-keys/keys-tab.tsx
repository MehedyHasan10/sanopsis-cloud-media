'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, KeyRound, Lock, MoreHorizontal, Pencil, Plus, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { API_KEY_SCOPES, type ApiKeyDto, type ApiKeyWithSecretDto, type ProjectDto } from '@cloudmedia/shared';
import { KeyFormDialog } from '@/components/api-keys/key-form-dialog';
import { keyStatus, secretEntries } from '@/components/api-keys/key-utils';
import { RotateKeyDialog } from '@/components/api-keys/rotate-key-dialog';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { SecretDialog } from '@/components/common/secret-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { useConfig } from '@/lib/config';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatDate, formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

export function useApiKeys(projectId: string, enabled = true) {
  return useQuery({
    queryKey: qk.keys.all(projectId),
    queryFn: ({ signal }) => api.get<ApiKeyDto[]>('/keys', { query: { projectId }, projectId, signal }),
    enabled,
  });
}

export function KeysTab({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const { can } = useWorkspace();
  const { apiUrl, mediaUrl } = useConfig();
  const canRead = can('keys:read');
  const canManage = can('keys:manage');
  const queryClient = useQueryClient();
  const query = useApiKeys(projectId, canRead);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ApiKeyDto | null>(null);
  const [rotating, setRotating] = useState<ApiKeyDto | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const [secret, setSecret] = useState<{ title: string; description: string; key: ApiKeyWithSecretDto } | null>(null);

  const revoke = useMutation({
    mutationFn: (key: ApiKeyDto) => api.delete(`/keys/${key.id}`, { projectId }),
    onSuccess: async (_, key) => {
      await queryClient.invalidateQueries({ queryKey: qk.keys.all(projectId) });
      toast.success(`“${key.name}” revoked`);
    },
    onError: (err) => toastError(err),
  });

  if (!canRead) {
    return (
      <EmptyState
        icon={Lock}
        title="You can't view API keys"
        description={`Your role in ${project.name} does not include the “keys:read” permission.`}
      />
    );
  }

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const now = query.dataUpdatedAt;
  const keys = query.data ?? [];
  const revokedCount = keys.filter((k) => k.revokedAt).length;
  const visible = showRevoked ? keys : keys.filter((k) => !k.revokedAt);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Authenticate with <span className="font-mono text-xs">Authorization: Basic base64(api_key:api_secret)</span>. Keys only access{' '}
          {project.name}.
        </p>
        <div className="flex items-center gap-3">
          {revokedCount > 0 ? (
            <div className="flex items-center gap-2">
              <Switch id="show-revoked" checked={showRevoked} onCheckedChange={setShowRevoked} />
              <Label htmlFor="show-revoked" className="font-normal whitespace-nowrap">
                Show revoked ({formatNumber(revokedCount)})
              </Label>
            </div>
          ) : null}
          {canManage ? (
            <Button onClick={openCreate}>
              <Plus className="size-4" /> Create key
            </Button>
          ) : null}
        </div>
      </div>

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
      ) : visible.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title={keys.length ? 'No active API keys' : 'No API keys yet'}
          description="Create a key to upload and manage media from your backend, CI pipelines or the SDKs. Never expose the secret in browsers or mobile apps."
          action={
            canManage ? (
              <Button onClick={openCreate}>
                <Plus className="size-4" /> Create key
              </Button>
            ) : null
          }
        />
      ) : (
        <Card className="gap-0 overflow-hidden p-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>API key</TableHead>
                <TableHead className="hidden md:table-cell">Secret</TableHead>
                <TableHead className="hidden lg:table-cell">Scopes</TableHead>
                <TableHead className="hidden xl:table-cell">Restrictions</TableHead>
                <TableHead className="hidden md:table-cell">Expires</TableHead>
                <TableHead className="hidden sm:table-cell">Last used</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((key) => {
                const status = keyStatus(key, now);
                const inactive = status.kind === 'revoked' || status.kind === 'expired';
                return (
                  <TableRow key={key.id} className={cn('align-top', inactive && 'text-muted-foreground')}>
                    <TableCell className="pl-4">
                      <p className={cn('font-medium', inactive && 'line-through decoration-muted-foreground/60')}>{key.name}</p>
                      <p className="text-xs text-muted-foreground">Created {formatDate(key.createdAt)}</p>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <code className="font-mono text-xs">{key.apiKey}</code>
                        <CopyButton value={key.apiKey} variant="ghost" size="icon-xs" toastMessage="API key copied" />
                      </div>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs md:table-cell">••••{key.secretLast4}</TableCell>
                    <TableCell className="hidden max-w-[16rem] lg:table-cell">
                      <ScopeBadges scopes={key.scopes} />
                    </TableCell>
                    <TableCell className="hidden text-xs xl:table-cell">
                      <div className="space-y-0.5">
                        {key.allowedIps.length ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <p tabIndex={0} className="w-fit underline decoration-dotted underline-offset-2">
                                {key.allowedIps.length === 1 ? key.allowedIps[0] : `${key.allowedIps.length} IP rules`}
                              </p>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs font-mono text-xs">{key.allowedIps.join(', ')}</TooltipContent>
                          </Tooltip>
                        ) : (
                          <p className="text-muted-foreground">Any IP</p>
                        )}
                        <p className="text-muted-foreground tabular-nums">
                          {key.rateLimitPerMinute ? `${formatNumber(key.rateLimitPerMinute)} req/min` : 'Default rate limit'}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-xs md:table-cell" title={key.expiresAt ? formatDateTime(key.expiresAt) : undefined}>
                      {key.expiresAt ? formatDate(key.expiresAt) : <span className="text-muted-foreground">Never</span>}
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">
                      {key.lastUsedAt ? (
                        <div title={formatDateTime(key.lastUsedAt)}>
                          <p>{formatRelative(key.lastUsedAt)}</p>
                          {key.lastUsedIp ? <p className="font-mono text-muted-foreground">{key.lastUsedIp}</p> : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Never</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {status.kind === 'rotated' && key.previousSecretExpiresAt ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant={status.variant} tabIndex={0}>
                              {status.label}
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent>Previous secret valid until {formatDateTime(key.previousSecretExpiresAt)}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <Badge variant={status.variant}>{status.label}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      {canManage && status.kind !== 'revoked' ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${key.name}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() => {
                                setEditing(key);
                                setFormOpen(true);
                              }}
                            >
                              <Pencil className="size-4" /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setRotating(key)}>
                              <RotateCcw className="size-4" /> Rotate secret
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setRevoking(key)}>
                              <Ban className="size-4" /> Revoke
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      {canManage ? (
        <>
          <KeyFormDialog
            key={editing?.id ?? 'new'}
            open={formOpen}
            onOpenChange={setFormOpen}
            projectId={projectId}
            apiKey={editing}
            onCreated={(key) =>
              setSecret({
                title: 'API key created',
                description: `“${key.name}” can now access ${project.name} with the selected scopes.`,
                key,
              })
            }
          />
          <RotateKeyDialog
            apiKey={rotating}
            projectId={projectId}
            onOpenChange={(open) => !open && setRotating(null)}
            onRotated={(key, graceHours) =>
              setSecret({
                title: 'New API secret',
                description:
                  graceHours > 0
                    ? `The previous secret of “${key.name}” keeps working for ${graceHours} hour${graceHours === 1 ? '' : 's'}.`
                    : `The previous secret of “${key.name}” no longer works.`,
                key,
              })
            }
          />
        </>
      ) : null}

      <SecretDialog
        open={secret !== null}
        onOpenChange={(open) => {
          if (!open) setSecret(null);
        }}
        title={secret?.title ?? ''}
        description={secret?.description}
        secrets={secret ? secretEntries(secret.key, { apiUrl, mediaUrl, cloudName: project.cloudName }) : []}
      />

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        description="Requests signed with this key fail immediately, including any rotated secret still in its grace period. This cannot be undone."
        confirmLabel="Revoke key"
        onConfirm={async () => {
          if (revoking) await revoke.mutateAsync(revoking);
        }}
      />
    </div>
  );
}

function ScopeBadges({ scopes, limit = 3 }: { scopes: string[]; limit?: number }) {
  if (scopes.length === API_KEY_SCOPES.length) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="secondary" tabIndex={0}>
            All scopes
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs font-mono text-xs">{scopes.join(', ')}</TooltipContent>
      </Tooltip>
    );
  }
  const shown = scopes.slice(0, limit);
  const rest = scopes.slice(limit);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((s) => (
        <Badge key={s} variant="outline" className="font-mono">
          {s}
        </Badge>
      ))}
      {rest.length ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="muted" tabIndex={0}>
              +{rest.length}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs font-mono text-xs">{rest.join(', ')}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
