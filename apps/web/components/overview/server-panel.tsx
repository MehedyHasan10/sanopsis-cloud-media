'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ArrowDown, ArrowUp, Lock, Server, Users } from 'lucide-react';
import { ErrorState } from '@/components/common/error-state';
import { DiskMeter, quotaTone } from '@/components/analytics/chart-kit';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import type { HealthReport, SystemMetrics } from '@/lib/api-contract-extensions';
import { isForbidden } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatDateTime, formatMs, formatNumber, formatPercent, formatRelative } from '@/lib/utils';

/** Seconds → "3d 4h", "5h 12m", "42m", "12s". */
export function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

const HEALTH_VARIANT: Record<HealthReport['status'], 'success' | 'warning' | 'destructive'> = {
  ok: 'success',
  degraded: 'warning',
  down: 'destructive',
};

const CHECK_VARIANT: Record<'up' | 'down' | 'disabled', 'success' | 'destructive' | 'muted'> = {
  up: 'success',
  down: 'destructive',
  disabled: 'muted',
};

function humanizeKey(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function AdminOnly() {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      <Lock className="size-4 shrink-0" aria-hidden />
      Host metrics are available to administrators.
    </div>
  );
}

function LiveIndicator({ updatedAt, stale }: { updatedAt: number; stale: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="relative flex size-2" aria-hidden>
        {!stale ? <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" /> : null}
        <span className={cn('relative inline-flex size-2 rounded-full', stale ? 'bg-warning' : 'bg-success')} />
      </span>
      <span className="font-medium text-foreground">{stale ? 'Stale' : 'Live'}</span>
      <span className="tabular-nums">{updatedAt ? `Updated ${format(updatedAt, 'HH:mm:ss')}` : null}</span>
    </div>
  );
}

function Metric({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="text-sm font-medium tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}

function HostSection({ host }: { host: NonNullable<SystemMetrics['host']> }) {
  const [l1, l5, l15] = host.cpu.loadAverage;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{host.hostname}</span>
        <span className="text-muted-foreground">{host.platform}</span>
        <span className="text-muted-foreground">up {formatUptime(host.uptimeSeconds)}</span>
      </div>
      <Metric label="CPU" value={formatPercent(host.cpu.usagePercent)}>
        {host.cpu.usagePercent !== null ? (
          <Progress
            value={Math.min(100, host.cpu.usagePercent)}
            indicatorClassName={quotaTone(host.cpu.usagePercent)}
            aria-label="CPU usage"
            aria-valuetext={formatPercent(host.cpu.usagePercent)}
          />
        ) : null}
        <p className="truncate text-xs text-muted-foreground tabular-nums" title={host.cpu.model}>
          {host.cpu.cores} cores · load {l1.toFixed(2)} / {l5.toFixed(2)} / {l15.toFixed(2)}
        </p>
      </Metric>
      <Metric label="Memory" value={formatPercent(host.memory.percent)}>
        <Progress
          value={Math.min(100, host.memory.percent)}
          indicatorClassName={quotaTone(host.memory.percent)}
          aria-label="Memory usage"
          aria-valuetext={`${formatBytes(host.memory.usedBytes)} of ${formatBytes(host.memory.totalBytes)}`}
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatBytes(host.memory.usedBytes)} of {formatBytes(host.memory.totalBytes)} · {formatBytes(host.memory.freeBytes)} free
        </p>
      </Metric>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-md border p-3">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ArrowDown className="size-3.5" aria-hidden /> Network in
          </p>
          <p className="mt-1 font-medium tabular-nums">{host.network ? `${formatBytes(host.network.rxBytesPerSec)}/s` : '—'}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{host.network ? `${formatBytes(host.network.rxTotalBytes)} total` : 'Measuring…'}</p>
        </div>
        <div className="rounded-md border p-3">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ArrowUp className="size-3.5" aria-hidden /> Network out
          </p>
          <p className="mt-1 font-medium tabular-nums">{host.network ? `${formatBytes(host.network.txBytesPerSec)}/s` : '—'}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{host.network ? `${formatBytes(host.network.txTotalBytes)} total` : 'Measuring…'}</p>
        </div>
      </div>
    </div>
  );
}

function QueueTotals({ queues, signedInUsers }: { queues: SystemMetrics['queues']; signedInUsers: number }) {
  const items: Array<{ label: string; value: number; tone?: string }> = [
    { label: 'Waiting', value: queues.waiting },
    { label: 'Active', value: queues.active },
    { label: 'Delayed', value: queues.delayed },
    { label: 'Failed', value: queues.failed, tone: queues.failed > 0 ? 'text-destructive' : undefined },
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 rounded-md border p-3">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users className="size-4" aria-hidden /> Signed-in users
        </span>
        <span className="text-lg font-semibold">{formatNumber(signedInUsers)}</span>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-medium">Queues</h3>
        <dl className="grid grid-cols-4 gap-2">
          {items.map((item) => (
            <div key={item.label} className="rounded-md border px-2 py-2 text-center">
              <dt className="text-[11px] text-muted-foreground">{item.label}</dt>
              <dd className={cn('font-semibold tabular-nums', item.tone)}>{formatNumber(item.value)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function HealthChecks({ health }: { health: HealthReport }) {
  const checks = Object.entries(health.checks);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Health checks</h3>
        <div className="flex items-center gap-2">
          <Badge variant={HEALTH_VARIANT[health.status] ?? 'outline'}>{humanizeKey(health.status)}</Badge>
          <span className="font-mono text-xs text-muted-foreground">v{health.version}</span>
        </div>
      </div>
      {checks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No health checks reported.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {checks.map(([name, check]) => (
            <li key={name} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate" title={check.message ?? undefined}>
                {humanizeKey(name)}
              </span>
              {check.latencyMs !== null && check.latencyMs !== undefined ? (
                <span className="text-xs text-muted-foreground tabular-nums">{formatMs(check.latencyMs)}</span>
              ) : null}
              <Badge variant={CHECK_VARIANT[check.status] ?? 'outline'}>{humanizeKey(check.status)}</Badge>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">API uptime {formatUptime(health.uptimeSeconds)}</p>
    </div>
  );
}

function Processes({ processes }: { processes: SystemMetrics['processes'] }) {
  if (processes.length === 0) return <p className="text-sm text-muted-foreground">No processes have reported in.</p>;
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Process</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Uptime</TableHead>
            <TableHead className="text-right">CPU</TableHead>
            <TableHead className="text-right">Memory (RSS)</TableHead>
            <TableHead className="text-right">Last seen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {processes.map((p) => (
            <TableRow key={`${p.name}-${p.instance}`}>
              <TableCell>
                <span className="font-medium">{p.name}</span>
                <span className="ml-2 font-mono text-xs text-muted-foreground">{p.instance}</span>
              </TableCell>
              <TableCell className="capitalize">{p.role}</TableCell>
              <TableCell>
                <Badge variant={p.status === 'up' ? 'success' : 'destructive'}>{p.status === 'up' ? 'Up' : 'Down'}</Badge>
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatUptime(p.uptimeSeconds)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatPercent(p.cpuPercent)}</TableCell>
              <TableCell className="text-right tabular-nums">{p.memoryRssBytes === null ? '—' : formatBytes(p.memoryRssBytes)}</TableCell>
              <TableCell className="text-right text-muted-foreground">
                {p.lastSeenAt ? (
                  <time dateTime={p.lastSeenAt} title={formatDateTime(p.lastSeenAt)}>
                    {formatRelative(p.lastSeenAt)}
                  </time>
                ) : (
                  '—'
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Live server panel: GET /system/metrics polled every 10 s. */
export function ServerPanel() {
  const metrics = useQuery({
    queryKey: qk.system.metrics,
    queryFn: ({ signal }) => api.get<SystemMetrics>('/system/metrics', { signal }),
    refetchInterval: (query) => (isForbidden(query.state.error) ? false : 10_000),
    retry: (count, err) => !isForbidden(err) && count < 2,
  });
  const data = metrics.data;
  const forbidden = isForbidden(metrics.error);

  let body: ReactNode;
  if (forbidden) body = <AdminOnly />;
  else if (metrics.isPending)
    body = (
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
      </div>
    );
  else if (!data) body = <ErrorState error={metrics.error} onRetry={() => void metrics.refetch()} compact />;
  else
    body = (
      <div className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-3">
          <section aria-label="Host" className="space-y-4">
            {data.host ? <HostSection host={data.host} /> : <AdminOnly />}
          </section>
          <section aria-label="Disks and queues" className="space-y-4">
            {data.host ? (
              <div className="space-y-3">
                <h3 className="text-sm font-medium">Disks</h3>
                {data.host.disks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No disks reported.</p>
                ) : (
                  data.host.disks.map((disk) => <DiskMeter key={disk.path} disk={disk} />)
                )}
              </div>
            ) : null}
            <QueueTotals queues={data.queues} signedInUsers={data.signedInUsers} />
          </section>
          <section aria-label="Health">
            <HealthChecks health={data.health} />
          </section>
        </div>
        <section aria-label="Processes" className="space-y-2">
          <h3 className="text-sm font-medium">Processes</h3>
          <Processes processes={data.processes} />
        </section>
      </div>
    );

  return (
    <Card role="region" aria-labelledby="server-panel-title">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Server className="size-4 text-muted-foreground" aria-hidden />
          <h2 id="server-panel-title" className="text-base font-semibold">
            Server
          </h2>
        </CardTitle>
        <CardDescription>Host resources, processes and service health</CardDescription>
        {data && !forbidden ? (
          <CardAction>
            <LiveIndicator updatedAt={metrics.dataUpdatedAt} stale={metrics.isError} />
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
