'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { format } from 'date-fns';
import { Activity, ArrowDown, ArrowUp, Cpu, HardDrive, HeartPulse, Layers, MemoryStick, Network, Server, Users } from 'lucide-react';
import type { ComponentStatus, HealthReport, SystemMetrics, SystemStatus } from '@/lib/api-contract-extensions';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CHART_COLORS, ChartContainer, ChartLegendContent, ChartTooltipContent, chartAxisProps, chartGridProps } from '@/components/ui/chart';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatDateTime, formatDuration, formatMs, formatNumber, formatPercent, formatRelative } from '@/lib/utils';
import { DiskBar, levelIndicatorClass, TableCard } from './admin-shared';

const MAX_SAMPLES = 60;

interface Sample {
  t: number;
  cpu: number | null; // null until the first CPU probe completes (a gap in the chart)
  memory: number;
}

const HEALTH_VARIANT: Record<HealthReport['status'], 'success' | 'warning' | 'destructive'> = { ok: 'success', degraded: 'warning', down: 'destructive' };
const CHECK_VARIANT: Record<'up' | 'down' | 'disabled', 'success' | 'destructive' | 'muted'> = { up: 'success', down: 'destructive', disabled: 'muted' };
const COMPONENT_VARIANT: Record<ComponentStatus, 'success' | 'warning' | 'destructive' | 'info' | 'muted'> = {
  operational: 'success',
  degraded: 'warning',
  outage: 'destructive',
  maintenance: 'info',
  disabled: 'muted',
};
const OVERALL_VARIANT: Record<SystemStatus['status'], 'success' | 'warning' | 'destructive' | 'info'> = {
  operational: 'success',
  degraded: 'warning',
  partial_outage: 'warning',
  major_outage: 'destructive',
  maintenance: 'info',
};

function formatRate(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`;
}

export function AdminHealth() {
  const metrics = useQuery({
    queryKey: qk.system.metrics,
    queryFn: ({ signal }) => api.get<SystemMetrics>('/system/metrics', { signal }),
    refetchInterval: 10_000,
  });
  const health = useQuery({
    queryKey: qk.system.health,
    queryFn: ({ signal }) => api.get<HealthReport>('/health', { signal }),
    refetchInterval: 10_000,
  });
  const status = useQuery({
    queryKey: qk.system.status,
    queryFn: ({ signal }) => api.get<SystemStatus>('/system/status', { signal, auth: false }),
    refetchInterval: 30_000,
  });

  // Rolling CPU / memory history built from the real samples polled during this session.
  const [history, setHistory] = useState<{ last: string | null; samples: Sample[] }>({ last: null, samples: [] });
  const m = metrics.data;
  if (m?.host && m.collectedAt !== history.last) {
    const sample: Sample = { t: new Date(m.collectedAt).getTime(), cpu: m.host.cpu.usagePercent, memory: m.host.memory.percent };
    setHistory((prev) => ({ last: m.collectedAt, samples: [...prev.samples, sample].slice(-MAX_SAMPLES) }));
  }

  const host = m?.host ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Server health"
        description={m ? `Metrics collected ${formatRelative(m.collectedAt)} · refreshes every 10 seconds` : 'Host metrics, processes and dependency checks.'}
      />

      {status.data?.maintenance.enabled ? (
        <Alert variant="warning">
          <Activity />
          <AlertTitle>Maintenance mode is enabled</AlertTitle>
          <AlertDescription>{status.data.maintenance.message ?? 'The platform is in maintenance mode.'}</AlertDescription>
        </Alert>
      ) : null}

      {metrics.isError && !m ? (
        <ErrorState error={metrics.error} onRetry={() => void metrics.refetch()} title="Could not load server metrics" />
      ) : (
        <>
          <section aria-label="Key metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="CPU"
              icon={Cpu}
              loading={!m}
              value={host ? formatPercent(host.cpu.usagePercent) : '—'}
              hint={host ? `${host.cpu.cores} cores · load ${host.cpu.loadAverage.map((l) => l.toFixed(2)).join(' / ')}` : 'Host data unavailable'}
            >
              {host && host.cpu.usagePercent !== null ? <Progress className="mt-3 h-1.5" value={host.cpu.usagePercent} indicatorClassName={levelIndicatorClass(host.cpu.usagePercent)} aria-label="CPU usage" /> : null}
            </StatCard>
            <StatCard
              label="Memory"
              icon={MemoryStick}
              loading={!m}
              value={host ? formatPercent(host.memory.percent) : '—'}
              hint={host ? `${formatBytes(host.memory.usedBytes)} of ${formatBytes(host.memory.totalBytes)}` : 'Host data unavailable'}
            >
              {host ? <Progress className="mt-3 h-1.5" value={host.memory.percent} indicatorClassName={levelIndicatorClass(host.memory.percent)} aria-label="Memory usage" /> : null}
            </StatCard>
            <StatCard
              label="Network"
              icon={Network}
              loading={!m}
              value={
                host?.network ? (
                  <span className="flex items-center gap-3 text-lg">
                    <span className="flex items-center gap-1" title="Received">
                      <ArrowDown className="size-4 text-muted-foreground" aria-label="In" />
                      {formatRate(host.network.rxBytesPerSec)}
                    </span>
                    <span className="flex items-center gap-1" title="Sent">
                      <ArrowUp className="size-4 text-muted-foreground" aria-label="Out" />
                      {formatRate(host.network.txBytesPerSec)}
                    </span>
                  </span>
                ) : (
                  '—'
                )
              }
              hint={host?.network ? `Total ${formatBytes(host.network.rxTotalBytes)} in · ${formatBytes(host.network.txTotalBytes)} out` : host ? 'Measuring…' : 'Host data unavailable'}
            />
            <StatCard
              label="Signed-in users"
              icon={Users}
              loading={!m}
              value={m ? formatNumber(m.signedInUsers) : '—'}
              hint={m ? `Queues: ${formatNumber(m.queues.active)} active · ${formatNumber(m.queues.waiting)} waiting · ${formatNumber(m.queues.failed)} failed` : undefined}
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>CPU & memory</CardTitle>
                <CardDescription>
                  Samples collected while this page is open ({history.samples.length}/{MAX_SAMPLES}, every 10 s)
                </CardDescription>
              </CardHeader>
              <CardContent>
                {history.samples.length < 2 ? (
                  <div className="flex h-56 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
                    {host || !m ? 'Collecting samples…' : 'Host metrics are not available for this server.'}
                  </div>
                ) : (
                  <ChartContainer className="h-56" aria-label="CPU and memory usage over time">
                    <LineChart data={history.samples} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <CartesianGrid {...chartGridProps} />
                      <XAxis
                        dataKey="t"
                        type="number"
                        scale="time"
                        domain={['dataMin', 'dataMax']}
                        {...chartAxisProps}
                        tickFormatter={(v: number) => format(new Date(v), 'HH:mm:ss')}
                        minTickGap={40}
                      />
                      <YAxis domain={[0, 100]} {...chartAxisProps} tickFormatter={(v: number) => `${v}%`} width={40} />
                      <Tooltip
                        content={
                          <ChartTooltipContent
                            valueFormatter={(v) => formatPercent(v)}
                            labelFormatter={(label) => (typeof label === 'number' ? format(new Date(label), 'HH:mm:ss') : label)}
                          />
                        }
                      />
                      <Legend content={<ChartLegendContent />} />
                      <Line type="monotone" dataKey="cpu" name="CPU" stroke={CHART_COLORS[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="memory" name="Memory" stroke={CHART_COLORS[1]} strokeWidth={2} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Server className="size-4 text-muted-foreground" aria-hidden /> Host
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!m ? (
                  <Skeleton className="h-40 w-full" />
                ) : !host ? (
                  <p className="text-sm text-muted-foreground">Host data is not available.</p>
                ) : (
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Hostname</dt>
                      <dd className="truncate font-mono text-xs">{host.hostname}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Platform</dt>
                      <dd className="truncate">{host.platform}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Uptime</dt>
                      <dd className="tabular-nums">{formatDuration(host.uptimeSeconds)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">CPU</dt>
                      <dd className="truncate text-right" title={host.cpu.model}>
                        {host.cpu.cores} × {host.cpu.model}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Load (1/5/15 min)</dt>
                      <dd className="tabular-nums">{host.cpu.loadAverage.map((l) => l.toFixed(2)).join(' · ')}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Memory free</dt>
                      <dd className="tabular-nums">{formatBytes(host.memory.freeBytes)}</dd>
                    </div>
                  </dl>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <HardDrive className="size-4 text-muted-foreground" aria-hidden /> Disks
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                {!m ? (
                  <Skeleton className="h-24 w-full" />
                ) : !host || host.disks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No disk data reported.</p>
                ) : (
                  host.disks.map((disk) => <DiskBar key={disk.path} disk={disk} />)
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <HeartPulse className="size-4 text-muted-foreground" aria-hidden /> Dependency checks
                </CardTitle>
                <CardDescription>
                  {health.data ? `API v${health.data.version} · up ${formatDuration(health.data.uptimeSeconds)}` : 'GET /health'}
                </CardDescription>
                <CardAction>
                  {health.data ? (
                    <Badge variant={HEALTH_VARIANT[health.data.status] ?? 'outline'} className="uppercase">
                      {health.data.status}
                    </Badge>
                  ) : null}
                </CardAction>
              </CardHeader>
              <CardContent>
                {health.isError && !health.data ? (
                  <ErrorState compact error={health.error} onRetry={() => void health.refetch()} />
                ) : !health.data ? (
                  <Skeleton className="h-24 w-full" />
                ) : (
                  <ul className="divide-y">
                    {Object.entries(health.data.checks).map(([name, check]) => (
                      <li key={name} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium capitalize">{name}</p>
                          {check.message ? <p className="truncate text-xs text-muted-foreground">{check.message}</p> : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {check.latencyMs !== null && check.latencyMs !== undefined ? (
                            <span className="text-xs tabular-nums text-muted-foreground">{formatMs(check.latencyMs)}</span>
                          ) : null}
                          <Badge variant={CHECK_VARIANT[check.status] ?? 'outline'}>{check.status}</Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="size-4 text-muted-foreground" aria-hidden /> Processes
              </CardTitle>
              <CardDescription>API, delivery, worker, AI and web processes reporting to this installation.</CardDescription>
            </CardHeader>
            <CardContent>
              {!m ? (
                <Skeleton className="h-32 w-full" />
              ) : m.processes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No processes reported.</p>
              ) : (
                <TableCard>
                  <Table>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead>Process</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Uptime</TableHead>
                        <TableHead className="text-right">CPU</TableHead>
                        <TableHead className="text-right">Memory</TableHead>
                        <TableHead>Last seen</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {m.processes.map((p) => (
                        <TableRow key={`${p.role}:${p.instance}`}>
                          <TableCell>
                            <p className="font-medium">{p.name}</p>
                            <p className="font-mono text-xs text-muted-foreground">{p.instance}</p>
                          </TableCell>
                          <TableCell className="capitalize">{p.role}</TableCell>
                          <TableCell>
                            <Badge variant={p.status === 'up' ? 'success' : 'destructive'}>{p.status}</Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{p.uptimeSeconds !== null ? formatDuration(p.uptimeSeconds) : '—'}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatPercent(p.cpuPercent)}</TableCell>
                          <TableCell className="text-right tabular-nums">{p.memoryRssBytes !== null ? formatBytes(p.memoryRssBytes) : '—'}</TableCell>
                          <TableCell className={cn(p.status === 'down' && 'text-destructive')} title={formatDateTime(p.lastSeenAt)}>
                            {formatRelative(p.lastSeenAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableCard>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Component status</CardTitle>
          <CardDescription>{status.data ? `Public status page data · v${status.data.version} · updated ${formatRelative(status.data.updatedAt)}` : 'GET /system/status'}</CardDescription>
          <CardAction>
            {status.data ? (
              <Badge variant={OVERALL_VARIANT[status.data.status] ?? 'outline'} className="capitalize">
                {status.data.status.replace('_', ' ')}
              </Badge>
            ) : null}
          </CardAction>
        </CardHeader>
        <CardContent>
          {status.isError && !status.data ? (
            <ErrorState compact error={status.error} onRetry={() => void status.refetch()} />
          ) : !status.data ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {status.data.components.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 rounded-md border p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{c.name}</p>
                    <p className="truncate text-xs text-muted-foreground" title={c.message ?? c.description ?? undefined}>
                      {c.message ?? c.description ?? ' '}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={COMPONENT_VARIANT[c.status] ?? 'outline'} className="capitalize">
                      {c.status}
                    </Badge>
                    {c.latencyMs !== null ? <span className="text-xs tabular-nums text-muted-foreground">{formatMs(c.latencyMs)}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
