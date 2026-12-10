'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DateRangeFilter, lastDays } from '@/components/common/date-range';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { readRange, useUrlState } from '@/components/analytics/use-url-state';
import { OverviewCharts } from '@/components/overview/overview-charts';
import { OverviewStats } from '@/components/overview/overview-stats';
import { ALL_PROJECTS, ProjectScopeSelect } from '@/components/overview/project-scope-select';
import { RecentActivity, RecentUploads } from '@/components/overview/recent-activity';
import { ServerPanel } from '@/components/overview/server-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { DashboardOverview } from '@/lib/api-contract-extensions';
import { qk } from '@/lib/query-keys';
import { useWorkspace } from '@/lib/workspace';

export function OverviewView() {
  const ws = useWorkspace();
  const { params, set } = useUrlState();
  const [fallbackRange] = useState(() => lastDays(30));
  const range = readRange(params, fallbackRange);
  const projectParam = params.get('project');
  const projectId = projectParam && ws.projects.some((p) => p.id === projectParam) ? projectParam : null;
  const organizationId = ws.organization?.id ?? null;

  const scope = { organizationId, projectId, from: range.from, to: range.to };
  const overview = useQuery({
    queryKey: qk.dashboard(scope),
    queryFn: ({ signal }) => api.get<DashboardOverview>('/dashboard/overview', { query: scope, signal }),
    enabled: !ws.isLoading,
    placeholderData: keepPreviousData,
  });
  const data = overview.data;
  const loading = ws.isLoading || overview.isPending;
  const dimmed = overview.isPlaceholderData && overview.isFetching;

  const scopeName = projectId
    ? (ws.projects.find((p) => p.id === projectId)?.name ?? 'Project')
    : ws.organization
      ? ws.organization.name
      : 'All organizations';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Overview"
        description={`Usage, delivery and system health for ${scopeName}.`}
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <ProjectScopeSelect
              projects={ws.projects}
              value={projectId ?? ALL_PROJECTS}
              onChange={(value) => set({ project: value === ALL_PROJECTS ? null : value })}
              disabled={ws.isLoading}
            />
            <DateRangeFilter value={range} onChange={(r) => set({ from: r.from, to: r.to })} className="w-full sm:w-auto" />
          </div>
        }
        className="mb-0"
      />

      {overview.isError && !data ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} title="Could not load the overview" />
      ) : (
        <>
          <OverviewStats data={data} loading={loading} />
          {data ? (
            <OverviewCharts data={data} dimmed={dimmed} />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-[22rem] rounded-xl" />
              ))}
            </div>
          )}
          {data ? (
            <div className="grid gap-4 lg:grid-cols-5">
              <RecentActivity items={data.recentActivity} className="lg:col-span-3" />
              <RecentUploads items={data.recentUploads} className="lg:col-span-2" />
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-5">
              <Skeleton className="h-80 rounded-xl lg:col-span-3" />
              <Skeleton className="h-80 rounded-xl lg:col-span-2" />
            </div>
          )}
        </>
      )}

      <ServerPanel />
    </div>
  );
}
