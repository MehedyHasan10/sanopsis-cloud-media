'use client';

import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity, Clock, Gauge, HardDrive, Network, ShieldAlert, Upload, Wand2, Lock, Building2 } from 'lucide-react';
import { DateRangeFilter, lastDays } from '@/components/common/date-range';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { AnalyticsCharts } from '@/components/analytics/analytics-charts';
import { ExportButtons } from '@/components/analytics/export-buttons';
import { FormatDistributionCard } from '@/components/analytics/format-distribution';
import { TopAssetsCard, TopProjectsCard, type TopAssetMetric } from '@/components/analytics/top-tables';
import { readRange, useUrlState } from '@/components/analytics/use-url-state';
import { ALL_PROJECTS, ProjectScopeSelect } from '@/components/overview/project-scope-select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { api } from '@/lib/api/client';
import type {
  AnalyticsInterval,
  AnalyticsTimeseries,
  FormatDistributionRow,
  TopAssetRow,
  TopProjectRow,
} from '@/lib/api-contract-extensions';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatCompact, formatMs, formatNumber, formatPercent } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const INTERVALS: Array<{ value: AnalyticsInterval; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

function parseInterval(value: string | null): AnalyticsInterval {
  return value === 'week' || value === 'month' || value === 'year' ? value : 'day';
}

function Totals({ data, loading }: { data: AnalyticsTimeseries | undefined; loading: boolean }) {
  const t = data?.totals;
  const exact = (n: number) => <span title={formatNumber(n)}>{formatCompact(n)}</span>;
  const cards = [
    {
      key: 'uploads',
      label: 'Uploads',
      icon: Upload,
      value: t ? exact(t.uploads) : null,
      hint: t ? `${formatBytes(t.uploadBytes)} · ${formatNumber(t.failedUploads)} failed` : undefined,
    },
    {
      key: 'bandwidth',
      label: 'Bandwidth',
      icon: Network,
      value: t ? formatBytes(t.bandwidthBytes) : null,
      hint: t ? `${formatCompact(t.requests)} delivery requests` : undefined,
    },
    {
      key: 'api',
      label: 'API requests',
      icon: Activity,
      value: t ? exact(t.apiRequests) : null,
      hint: t ? `${formatNumber(t.apiErrors)} errors` : undefined,
    },
    {
      key: 'transformations',
      label: 'Transformations',
      icon: Wand2,
      value: t ? exact(t.transformations) : null,
      hint: t ? 'Derivatives rendered' : undefined,
    },
    {
      key: 'cache',
      label: 'Cache hit ratio',
      icon: Gauge,
      value: t ? (t.cacheHitRatio === null ? '—' : formatPercent(t.cacheHitRatio * 100)) : null,
      hint: t ? `${formatCompact(t.cacheHits)} hits · ${formatCompact(t.cacheMisses)} misses` : undefined,
    },
    {
      key: 'failed',
      label: 'Failed requests',
      icon: ShieldAlert,
      value: t ? exact(t.failedRequests) : null,
      hint: t ? (t.requests > 0 ? `${formatPercent((t.failedRequests / t.requests) * 100)} of requests` : 'No delivery requests') : undefined,
    },
    {
      key: 'processing',
      label: 'Avg processing time',
      icon: Clock,
      value: t ? formatMs(t.avgProcessingMs) : null,
      hint: t ? `${formatNumber(t.processingJobs)} jobs · ${formatNumber(t.failedJobs)} failed` : undefined,
    },
    {
      key: 'storage',
      label: 'Storage',
      icon: HardDrive,
      value: t ? (t.storageBytes === null ? '—' : formatBytes(t.storageBytes)) : null,
      hint: t ? 'Latest size in the range' : undefined,
    },
  ];
  return (
    <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {cards.map((c) => (
        <StatCard key={c.key} label={c.label} icon={c.icon} value={c.value} hint={c.hint} loading={loading || !t} />
      ))}
    </section>
  );
}

export function AnalyticsView() {
  const ws = useWorkspace();
  const { params, set } = useUrlState();
  const [fallbackRange] = useState(() => lastDays(30));
  const range = readRange(params, fallbackRange);
  const interval = parseInterval(params.get('interval'));
  const metric: TopAssetMetric = params.get('metric') === 'bandwidth' ? 'bandwidth' : 'requests';

  const projectParam = params.get('project');
  const scopedProject = projectParam ? (ws.projects.find((p) => p.id === projectParam) ?? null) : null;
  const projectId = scopedProject?.id ?? null;
  const organizationId = ws.organization?.id ?? null;

  const allowed = scopedProject ? scopedProject.permissions.includes('analytics:read') : ws.canOrg('analytics:read');
  const hasScope = projectId !== null || organizationId !== null;
  const enabled = !ws.isLoading && hasScope && allowed;

  const scopeQuery = projectId ? { projectId } : { organizationId };
  const rangeQuery = { ...scopeQuery, from: range.from, to: range.to };
  const timeseriesQuery = { ...rangeQuery, interval };

  const timeseries = useQuery({
    queryKey: qk.analytics('timeseries', timeseriesQuery),
    queryFn: ({ signal }) => api.get<AnalyticsTimeseries>('/analytics/timeseries', { query: timeseriesQuery, signal }),
    enabled,
    placeholderData: keepPreviousData,
  });

  const topAssetsQuery = { ...rangeQuery, metric, limit: 10 };
  const topAssets = useQuery({
    queryKey: qk.analytics('top-assets', topAssetsQuery),
    queryFn: ({ signal }) => api.get<TopAssetRow[]>('/analytics/top-assets', { query: topAssetsQuery, signal }),
    enabled,
    placeholderData: keepPreviousData,
  });

  const topProjectsQuery = { organizationId, from: range.from, to: range.to, limit: 10 };
  const topProjects = useQuery({
    queryKey: qk.analytics('top-projects', topProjectsQuery),
    queryFn: ({ signal }) => api.get<TopProjectRow[]>('/analytics/top-projects', { query: topProjectsQuery, signal }),
    enabled: enabled && !projectId && organizationId !== null,
    placeholderData: keepPreviousData,
  });

  const formats = useQuery({
    queryKey: qk.analytics('formats', scopeQuery),
    queryFn: ({ signal }) => api.get<FormatDistributionRow[]>('/analytics/formats', { query: scopeQuery, signal }),
    enabled,
    placeholderData: keepPreviousData,
  });

  const scopeLabel = scopedProject ? scopedProject.name : (ws.organization?.name ?? 'your organization');

  let content: ReactNode;
  if (ws.isLoading) {
    content = (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-80 rounded-xl" />
      </div>
    );
  } else if (ws.error && !hasScope) {
    content = <ErrorState error={ws.error} onRetry={ws.refetch} />;
  } else if (!hasScope) {
    content = (
      <EmptyState
        icon={Building2}
        title="No organization yet"
        description="Analytics are collected per organization and project. Create or join an organization to see usage data."
      />
    );
  } else if (!allowed) {
    content = (
      <EmptyState
        icon={Lock}
        title="You can't view analytics here"
        description={`Your role in ${scopeLabel} does not include the “analytics:read” permission.${
          scopedProject ? '' : ' Pick a project you have analytics access to, or ask an organization owner or administrator.'
        }`}
      />
    );
  } else {
    const dimmed = timeseries.isPlaceholderData && timeseries.isFetching;
    content = (
      <div className="space-y-6">
        {timeseries.isError && !timeseries.data ? (
          <ErrorState error={timeseries.error} onRetry={() => void timeseries.refetch()} title="Could not load analytics" />
        ) : (
          <>
            <Totals data={timeseries.data} loading={timeseries.isPending} />
            {timeseries.data ? (
              <AnalyticsCharts data={timeseries.data} dimmed={dimmed} />
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className="h-[22rem] rounded-xl" />
                ))}
              </div>
            )}
          </>
        )}

        <div className="grid gap-4 xl:grid-cols-2">
          <TopAssetsCard
            rows={topAssets.data}
            loading={topAssets.isPending}
            error={topAssets.isError && !topAssets.data ? topAssets.error : null}
            onRetry={() => void topAssets.refetch()}
            metric={metric}
            onMetricChange={(m) => set({ metric: m === 'requests' ? null : m })}
            dimmed={topAssets.isPlaceholderData && topAssets.isFetching}
          />
          <FormatDistributionCard
            rows={formats.data}
            loading={formats.isPending}
            error={formats.isError && !formats.data ? formats.error : null}
            onRetry={() => void formats.refetch()}
            dimmed={formats.isPlaceholderData && formats.isFetching}
          />
        </div>

        {!projectId ? (
          <TopProjectsCard
            rows={topProjects.data}
            loading={topProjects.isPending}
            error={topProjects.isError && !topProjects.data ? topProjects.error : null}
            onRetry={() => void topProjects.refetch()}
            onSelectProject={(id) => set({ project: id })}
            dimmed={topProjects.isPlaceholderData && topProjects.isFetching}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Uploads, delivery, API traffic and processing for ${scopedProject ? scopedProject.name : 'all projects'}.`}
        actions={<ExportButtons query={timeseriesQuery} from={range.from} to={range.to} disabled={!enabled} />}
        className="mb-0"
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" role="group" aria-label="Analytics filters">
        <ProjectScopeSelect
          projects={ws.projects}
          value={projectId ?? ALL_PROJECTS}
          onChange={(value) => set({ project: value === ALL_PROJECTS ? null : value })}
          allLabel="Organization (all projects)"
          disabled={ws.isLoading}
          className="sm:w-64"
        />
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={interval}
          onValueChange={(v) => {
            if (v) set({ interval: v === 'day' ? null : v });
          }}
          aria-label="Interval"
          className="w-full sm:w-auto"
        >
          {INTERVALS.map((i) => (
            <ToggleGroupItem key={i.value} value={i.value} className="px-3">
              {i.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DateRangeFilter value={range} onChange={(r) => set({ from: r.from, to: r.to })} className="w-full sm:ml-auto sm:w-auto" />
      </div>
      {content}
    </div>
  );
}
