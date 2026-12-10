'use client';

import Link from 'next/link';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  ArrowRight,
  Building2,
  Cpu,
  Database,
  FileClock,
  FolderKanban,
  Gauge,
  HardDrive,
  HeartPulse,
  Images,
  Layers,
  ListChecks,
  MemoryStick,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Paginated } from '@cloudmedia/shared';
import type { AdminStorageReport, HealthReport, QueueSummary, SystemMetrics } from '@/lib/api-contract-extensions';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatDuration, formatMs, formatNumber, formatPercent, formatRelative } from '@/lib/utils';
import { DiskBar, levelIndicatorClass, UsageMeter } from './admin-shared';

function useTotal(path: string, section: string) {
  return useQuery({
    queryKey: qk.admin.section(section, { page: 1, pageSize: 1 }),
    queryFn: ({ signal }) => api.get<Paginated<unknown>>(path, { query: { page: 1, pageSize: 1 }, signal }),
    staleTime: 30_000,
  });
}

function TotalCard({
  label,
  icon: Icon,
  query,
  href,
}: {
  label: string;
  icon: LucideIcon;
  query: UseQueryResult<Paginated<unknown>>;
  href: string;
}) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium text-muted-foreground">{label}</p>
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </div>
        {query.isLoading ? (
          <Skeleton className="mt-2 h-7 w-24" />
        ) : query.isError ? (
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} className="mt-2 border-0 bg-transparent p-0" />
        ) : (
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{formatNumber(query.data?.total ?? 0)}</p>
        )}
        <Link href={href} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
          Manage <ArrowRight className="size-3" aria-hidden />
        </Link>
      </CardContent>
    </Card>
  );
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

const QUICK_LINKS: Array<{ href: string; label: string; description: string; icon: LucideIcon }> = [
  { href: '/admin/users', label: 'Users', description: 'Suspend, promote, reset 2FA', icon: Users },
  { href: '/admin/organizations', label: 'Organizations', description: 'Plans, quotas, suspension', icon: Building2 },
  { href: '/admin/projects', label: 'Projects', description: 'Quotas and API limits', icon: FolderKanban },
  { href: '/admin/assets', label: 'Assets', description: 'Global search and abuse handling', icon: Images },
  { href: '/admin/storage', label: 'Storage', description: 'Disks, allocation, prefixes', icon: HardDrive },
  { href: '/admin/limits', label: 'API limits', description: 'Platform and project rate limits', icon: Gauge },
  { href: '/admin/settings', label: 'Settings', description: 'Maintenance, features, email…', icon: Settings },
  { href: '/admin/queues', label: 'Queues & workers', description: 'Throughput and worker heartbeats', icon: Layers },
  { href: '/admin/failed-jobs', label: 'Failed jobs', description: 'Retry or discard failures', icon: ListChecks },
  { href: '/admin/health', label: 'Server health', description: 'CPU, memory, components', icon: HeartPulse },
  { href: '/admin/logs/system', label: 'System logs', description: 'Warnings and errors', icon: ScrollText },
  { href: '/admin/logs/security', label: 'Security logs', description: 'Sign-ins and security events', icon: ShieldAlert },
  { href: '/admin/logs/audit', label: 'Audit logs', description: 'Every administrative change', icon: FileClock },
  { href: '/admin/backups', label: 'Backups', description: 'Create, verify, restore', icon: Archive },
  { href: '/admin/plans', label: 'Plans', description: 'Quotas and features per plan', icon: ShieldCheck },
];

export function AdminOverview() {
  const users = useTotal('/admin/users', 'users');
  const organizations = useTotal('/admin/organizations', 'organizations');
  const projects = useTotal('/admin/projects', 'projects');
  const assets = useTotal('/admin/assets', 'assets');

  const storage = useQuery({
    queryKey: qk.admin.section('storage'),
    queryFn: ({ signal }) => api.get<AdminStorageReport>('/admin/storage', { signal }),
    staleTime: 30_000,
  });
  const queues = useQuery({
    queryKey: qk.admin.section('queues'),
    queryFn: ({ signal }) => api.get<QueueSummary[]>('/admin/queues', { signal }),
    refetchInterval: 15_000,
  });
  const metrics = useQuery({
    queryKey: qk.system.metrics,
    queryFn: ({ signal }) => api.get<SystemMetrics>('/system/metrics', { signal }),
    refetchInterval: 10_000,
  });
  const health = useQuery({
    queryKey: qk.system.health,
    queryFn: ({ signal }) => api.get<HealthReport>('/health', { signal }),
    refetchInterval: 30_000,
  });

  const queueTotals = (queues.data ?? []).reduce(
    (acc, q) => ({
      waiting: acc.waiting + q.counts.waiting,
      active: acc.active + q.counts.active,
      failed: acc.failed + q.counts.failed,
      paused: acc.paused + (q.paused ? 1 : 0),
    }),
    { waiting: 0, active: 0, failed: 0, paused: 0 },
  );

  const host = metrics.data?.host ?? null;
  const worstDisk = host?.disks.length ? [...host.disks].sort((a, b) => b.percent - a.percent)[0] : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Platform overview" description="Live totals, capacity and health across every organization on this installation." />

      <section aria-label="Platform totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <TotalCard label="Users" icon={Users} query={users} href="/admin/users" />
        <TotalCard label="Organizations" icon={Building2} query={organizations} href="/admin/organizations" />
        <TotalCard label="Projects" icon={FolderKanban} query={projects} href="/admin/projects" />
        <TotalCard label="Assets" icon={Images} query={assets} href="/admin/assets" />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Storage */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="size-4 text-muted-foreground" aria-hidden /> Storage
            </CardTitle>
            <CardDescription>Stored originals and renditions vs. allocated quotas</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/admin/storage">Details</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {storage.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : storage.isError ? (
              <ErrorState compact error={storage.error} onRetry={() => void storage.refetch()} />
            ) : storage.data ? (
              <>
                <div>
                  <p className="mb-1 text-xs font-medium text-muted-foreground">Storage used (all organizations)</p>
                  <UsageMeter used={storage.data.totals.storageUsedBytes} quota={storage.data.totals.storageQuotaBytes} label="Platform storage usage" />
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Bandwidth this month</dt>
                    <dd className="font-semibold tabular-nums">{formatBytes(storage.data.totals.bandwidthBytesThisMonth)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Stored assets</dt>
                    <dd className="font-semibold tabular-nums">{formatNumber(storage.data.totals.assets)}</dd>
                  </div>
                </dl>
              </>
            ) : null}
          </CardContent>
        </Card>

        {/* Queues */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Layers className="size-4 text-muted-foreground" aria-hidden /> Background jobs
            </CardTitle>
            <CardDescription>{queues.data ? `Across ${queues.data.length} queues` : 'Queued, running and failed jobs'}</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/admin/queues">Queues</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {queues.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : queues.isError ? (
              <ErrorState compact error={queues.error} onRetry={() => void queues.refetch()} />
            ) : (
              <div className="space-y-3">
                <dl className="grid grid-cols-3 gap-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Waiting</dt>
                    <dd className="text-xl font-semibold tabular-nums">{formatNumber(queueTotals.waiting)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Active</dt>
                    <dd className="text-xl font-semibold tabular-nums">{formatNumber(queueTotals.active)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Failed</dt>
                    <dd className={cn('text-xl font-semibold tabular-nums', queueTotals.failed > 0 && 'text-destructive')}>
                      {formatNumber(queueTotals.failed)}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-2">
                  {queueTotals.paused > 0 ? <Badge variant="warning">{queueTotals.paused} paused</Badge> : null}
                  {queueTotals.failed > 0 ? (
                    <Button variant="outline" size="sm" asChild>
                      <Link href="/admin/failed-jobs">Review failed jobs</Link>
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">No failed jobs retained.</p>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Health */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HeartPulse className="size-4 text-muted-foreground" aria-hidden /> Health
            </CardTitle>
            <CardDescription>
              {health.data ? `v${health.data.version} · up ${formatDuration(health.data.uptimeSeconds)}` : 'Dependency checks'}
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
            {health.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : health.isError ? (
              <ErrorState compact error={health.error} onRetry={() => void health.refetch()} />
            ) : health.data ? (
              <ul className="space-y-1.5 text-sm">
                {Object.entries(health.data.checks).map(([name, check]) => (
                  <li key={name} className="flex items-center justify-between gap-2">
                    <span className="capitalize">{name}</span>
                    <span className="flex items-center gap-2">
                      {check.latencyMs !== null && check.latencyMs !== undefined ? (
                        <span className="text-xs text-muted-foreground tabular-nums">{formatMs(check.latencyMs)}</span>
                      ) : null}
                      <Badge variant={CHECK_VARIANT[check.status] ?? 'outline'}>{check.status}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Server metrics */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="size-4 text-muted-foreground" aria-hidden /> Server
          </CardTitle>
          <CardDescription>
            {host ? `${host.hostname} · ${host.platform} · updated ${formatRelative(metrics.data?.collectedAt)}` : 'Host metrics, refreshed every 10 seconds'}
          </CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/admin/health">Health</Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {metrics.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          ) : metrics.isError ? (
            <ErrorState compact error={metrics.error} onRetry={() => void metrics.refetch()} />
          ) : metrics.data ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              <MetricGauge icon={Cpu} label="CPU" percent={host?.cpu.usagePercent ?? null} hint={host ? `${host.cpu.cores} cores · load ${host.cpu.loadAverage[0].toFixed(2)}` : 'Host data unavailable'} />
              <MetricGauge
                icon={MemoryStick}
                label="Memory"
                percent={host?.memory.percent ?? null}
                hint={host ? `${formatBytes(host.memory.usedBytes)} of ${formatBytes(host.memory.totalBytes)}` : 'Host data unavailable'}
              />
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <HardDrive className="size-4" aria-hidden /> Fullest disk
                </p>
                {worstDisk ? <DiskBar disk={worstDisk} /> : <p className="text-sm text-muted-foreground">No disk data</p>}
              </div>
              <div className="space-y-1">
                <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <Users className="size-4" aria-hidden /> Signed-in users
                </p>
                <p className="text-2xl font-semibold tabular-nums">{formatNumber(metrics.data.signedInUsers)}</p>
                <p className="text-xs text-muted-foreground">Users with an active session</p>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Quick links */}
      <section aria-labelledby="admin-sections">
        <h2 id="admin-sections" className="mb-3 text-sm font-semibold text-muted-foreground">
          Administration
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {QUICK_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="group flex items-start gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <link.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{link.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{link.description}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function MetricGauge({ icon: Icon, label, percent, hint }: { icon: LucideIcon; label: string; percent: number | null; hint: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Icon className="size-4" aria-hidden /> {label}
        </p>
        <span className="text-lg font-semibold tabular-nums">{formatPercent(percent)}</span>
      </div>
      <Progress value={percent ?? 0} indicatorClassName={levelIndicatorClass(percent)} aria-label={`${label} usage`} />
      <p className="truncate text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
