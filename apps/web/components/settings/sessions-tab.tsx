'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LogOut, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import type { SessionDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { DeviceDto } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, formatDateTime, formatRelative, pluralize } from '@/lib/utils';
import { describeUserAgent, deviceIcon } from './user-agent';

function RelativeTime({ value }: { value: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-default tabular-nums">{formatRelative(value)}</span>
      </TooltipTrigger>
      <TooltipContent>{formatDateTime(value)}</TooltipContent>
    </Tooltip>
  );
}

function CurrentBadge() {
  return (
    <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
      This device
    </Badge>
  );
}

function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="divide-y">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-6 py-4">
          <Skeleton className="size-8 rounded-md" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
          <Skeleton className="h-8 w-20" />
        </div>
      ))}
    </div>
  );
}

export function SessionsTab() {
  return (
    <div className="space-y-6">
      <SessionsCard />
      <DevicesCard />
    </div>
  );
}

function SessionsCard() {
  const queryClient = useQueryClient();
  const [revoking, setRevoking] = useState<SessionDto | null>(null);
  const [revokeAllOpen, setRevokeAllOpen] = useState(false);

  const query = useQuery({
    queryKey: qk.account.sessions,
    queryFn: ({ signal }) => api.get<SessionDto[]>('/account/sessions', { signal }),
  });
  const sessions = query.data ?? [];
  const others = sessions.filter((s) => !s.current).length;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: qk.account.sessions });
    void queryClient.invalidateQueries({ queryKey: qk.account.devices });
  };

  const revoke = useMutation({
    mutationFn: (session: SessionDto) => api.delete(`/account/sessions/${session.id}`),
    onSuccess: (_d, session) => {
      toast.success(`Signed out ${session.deviceName ?? describeUserAgent(session.userAgent)}`);
      queryClient.setQueryData<SessionDto[]>(qk.account.sessions, (old) => old?.filter((s) => s.id !== session.id));
      invalidate();
    },
    onError: (err) => toastError(err),
  });

  const revokeOthers = useMutation({
    mutationFn: () => api.delete<{ revoked: number }>('/account/sessions'),
    onSuccess: ({ revoked }) => {
      toast.success(revoked > 0 ? `Signed out ${pluralize(revoked, 'other session')}` : 'No other sessions were active');
      invalidate();
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Active sessions</CardTitle>
        <CardDescription>Browsers and apps currently signed in to your account. Sign out any you don&apos;t recognise.</CardDescription>
        {others > 0 ? (
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setRevokeAllOpen(true)}>
              <LogOut /> <span className="hidden sm:inline">Sign out all other sessions</span>
              <span className="sm:hidden">Sign out others</span>
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="px-0">
        {query.isLoading ? (
          <TableSkeleton />
        ) : query.isError ? (
          <div className="px-6">
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-6">
            <EmptyState icon={MonitorSmartphone} title="No active sessions" description="Sessions appear here after you sign in." />
          </div>
        ) : (
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Device</TableHead>
                <TableHead>IP address</TableHead>
                <TableHead>Last active</TableHead>
                <TableHead>Signed in</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="pr-6 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((session) => {
                const label = session.deviceName ?? describeUserAgent(session.userAgent);
                const Icon = deviceIcon(session.userAgent, label);
                return (
                  <TableRow key={session.id}>
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/50">
                          <Icon className="size-4 text-muted-foreground" aria-hidden />
                        </div>
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            {label}
                            {session.current ? <CurrentBadge /> : null}
                            {session.mfaVerified ? (
                              <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
                                <ShieldCheck aria-hidden /> 2FA verified
                              </Badge>
                            ) : null}
                          </p>
                          {session.userAgent ? (
                            <p className="max-w-72 truncate text-xs text-muted-foreground" title={session.userAgent}>
                              {session.userAgent}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{session.ip ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <RelativeTime value={session.lastUsedAt} />
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(session.createdAt)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <RelativeTime value={session.expiresAt} />
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      {session.current ? (
                        <span className="text-xs text-muted-foreground">Current</span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setRevoking(session)}
                          loading={revoke.isPending && revoke.variables?.id === session.id}
                        >
                          Sign out
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Sign out this session?"
        description={
          revoking
            ? `${revoking.deviceName ?? describeUserAgent(revoking.userAgent)}${revoking.ip ? ` (${revoking.ip})` : ''} will be signed out and must sign in again.`
            : undefined
        }
        confirmLabel="Sign out session"
        onConfirm={async () => {
          if (revoking) await revoke.mutateAsync(revoking);
        }}
      />
      <ConfirmDialog
        open={revokeAllOpen}
        onOpenChange={setRevokeAllOpen}
        title="Sign out all other sessions?"
        description={`Every session except this one (${pluralize(others, 'session')}) will be signed out. You stay signed in on this device.`}
        confirmLabel="Sign out other sessions"
        onConfirm={() => revokeOthers.mutateAsync()}
      />
    </Card>
  );
}

function DevicesCard() {
  const queryClient = useQueryClient();
  const [revoking, setRevoking] = useState<DeviceDto | null>(null);

  const query = useQuery({
    queryKey: qk.account.devices,
    queryFn: ({ signal }) => api.get<DeviceDto[]>('/account/devices', { signal }),
  });
  const devices = query.data ?? [];

  const revoke = useMutation({
    mutationFn: (device: DeviceDto) => api.delete<{ revoked: number }>(`/account/devices/${encodeURIComponent(device.deviceId)}`),
    onSuccess: ({ revoked }, device) => {
      toast.success(`Signed out ${device.deviceName ?? 'device'}`, {
        description: revoked > 0 ? `${pluralize(revoked, 'session')} ended.` : 'It had no active sessions.',
      });
      void queryClient.invalidateQueries({ queryKey: qk.account.devices });
      void queryClient.invalidateQueries({ queryKey: qk.account.sessions });
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Devices</CardTitle>
        <CardDescription>Every browser or device that has signed in to your account, including ones with no active session.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {query.isLoading ? (
          <TableSkeleton />
        ) : query.isError ? (
          <div className="px-6">
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          </div>
        ) : devices.length === 0 ? (
          <div className="px-6">
            <EmptyState icon={MonitorSmartphone} title="No devices" description="Devices appear here after you sign in." />
          </div>
        ) : (
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Device</TableHead>
                <TableHead>Last IP</TableHead>
                <TableHead>Last active</TableHead>
                <TableHead>First seen</TableHead>
                <TableHead className="text-right">Active sessions</TableHead>
                <TableHead className="pr-6 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {devices.map((device) => {
                const label = device.deviceName ?? 'Unknown device';
                const Icon = deviceIcon(null, label);
                return (
                  <TableRow key={device.deviceId}>
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/50">
                          <Icon className="size-4 text-muted-foreground" aria-hidden />
                        </div>
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          {label}
                          {device.current ? <CurrentBadge /> : null}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{device.lastIp ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <RelativeTime value={device.lastUsedAt} />
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{formatDate(device.firstSeenAt)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {device.activeSessions > 0 ? device.activeSessions : <span className="text-muted-foreground">0</span>}
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      {device.current ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default text-xs text-muted-foreground">Current</span>
                          </TooltipTrigger>
                          <TooltipContent>Use “Sign out” in the account menu to end this device&apos;s session.</TooltipContent>
                        </Tooltip>
                      ) : device.activeSessions > 0 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setRevoking(device)}
                          loading={revoke.isPending && revoke.variables?.deviceId === device.deviceId}
                        >
                          Sign out device
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Signed out</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Sign out this device?"
        description={
          revoking
            ? `${revoking.deviceName ?? 'This device'}${revoking.lastIp ? ` (last seen from ${revoking.lastIp})` : ''} will be signed out of ${pluralize(revoking.activeSessions, 'active session')} and must sign in again.`
            : undefined
        }
        confirmLabel="Sign out device"
        onConfirm={async () => {
          if (revoking) await revoke.mutateAsync(revoking);
        }}
      />
    </Card>
  );
}
