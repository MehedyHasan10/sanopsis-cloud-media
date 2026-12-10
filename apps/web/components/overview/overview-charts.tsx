'use client';

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { CATEGORY_LABELS, type UsageSeriesPoint } from '@cloudmedia/shared';
import {
  CATEGORY_COLORS,
  CATEGORY_ORDER,
  ChartCard,
  DonutChart,
  ERROR_COLOR,
  SERIES_COLOR,
  allZero,
  bytesTick,
  formatBucket,
  formatBucketLong,
  peakOf,
  sumBy,
  type DonutDatum,
} from '@/components/analytics/chart-kit';
import { ChartContainer, ChartLegendContent, ChartTooltipContent, chartAxisProps, chartGridProps } from '@/components/ui/chart';
import type { DashboardOverview } from '@/lib/api-contract-extensions';
import { formatBytes, formatCompact, formatNumber } from '@/lib/utils';

const xAxis = {
  ...chartAxisProps,
  dataKey: 'date',
  tickFormatter: (v: string | number) => formatBucket(v),
  minTickGap: 24,
  tickMargin: 8,
} as const;

const tooltipLabel = (label: string | number) => formatBucketLong(label);

function rangeLabel(scope: DashboardOverview['scope']): string {
  return `${formatBucketLong(scope.from)} to ${formatBucketLong(scope.to)}`;
}

export function OverviewCharts({ data, dimmed }: { data: DashboardOverview; dimmed?: boolean }) {
  const series: UsageSeriesPoint[] = data.series;
  const period = rangeLabel(data.scope);

  const uploads = sumBy(series, (p) => p.uploads);
  const failed = sumBy(series, (p) => p.failedUploads);
  const uploadPeak = peakOf(series, (p) => p.uploads + p.failedUploads);

  const bandwidth = sumBy(series, (p) => p.bandwidthBytes);
  const bandwidthPeak = peakOf(series, (p) => p.bandwidthBytes);

  const apiRequests = sumBy(series, (p) => p.apiRequests);
  const apiErrors = sumBy(series, (p) => p.apiErrors);

  const byCategory = new Map(data.categories.map((c) => [c.category, c]));
  const donut: DonutDatum[] = CATEGORY_ORDER.map((category) => {
    const row = byCategory.get(category);
    return {
      key: category,
      name: CATEGORY_LABELS[category],
      value: row?.count ?? 0,
      fill: CATEGORY_COLORS[category],
      detail: formatBytes(row?.bytes ?? 0),
    };
  });
  const totalAssets = sumBy(donut, (d) => d.value);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title="Uploads per day"
        description="Successful and failed uploads"
        dimmed={dimmed}
        empty={allZero(series, ['uploads', 'failedUploads'])}
        emptyMessage="No uploads in this period."
        summary={`From ${period}: ${formatNumber(uploads)} successful and ${formatNumber(failed)} failed uploads.${
          uploadPeak ? ` Busiest day ${formatBucketLong(uploadPeak.date)} with ${formatNumber(uploadPeak.uploads + uploadPeak.failedUploads)} uploads.` : ''
        }`}
        table={{
          columns: ['Day', 'Successful', 'Failed'],
          rows: series.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date), formatNumber(p.uploads), formatNumber(p.failedUploads)] })),
        }}
      >
        <ChartContainer>
          <BarChart data={series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid {...chartGridProps} />
            <XAxis {...xAxis} />
            <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={<ChartTooltipContent labelFormatter={tooltipLabel} valueFormatter={(v) => formatNumber(v)} />} />
            <Legend content={<ChartLegendContent />} />
            <Bar dataKey="uploads" name="Successful" stackId="uploads" fill={SERIES_COLOR} stroke="var(--card)" strokeWidth={1} maxBarSize={24} isAnimationActive={false} />
            <Bar
              dataKey="failedUploads"
              name="Failed"
              stackId="uploads"
              fill={ERROR_COLOR}
              stroke="var(--card)"
              strokeWidth={1}
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard
        title="Bandwidth per day"
        description="Bytes delivered"
        dimmed={dimmed}
        empty={allZero(series, ['bandwidthBytes'])}
        emptyMessage="No delivery traffic in this period."
        summary={`From ${period}: ${formatBytes(bandwidth)} delivered.${
          bandwidthPeak ? ` Peak ${formatBytes(bandwidthPeak.bandwidthBytes)} on ${formatBucketLong(bandwidthPeak.date)}.` : ''
        }`}
        table={{
          columns: ['Day', 'Bandwidth', 'Requests'],
          rows: series.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date), formatBytes(p.bandwidthBytes), formatNumber(p.requests)] })),
        }}
      >
        <ChartContainer>
          <AreaChart data={series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid {...chartGridProps} />
            <XAxis {...xAxis} />
            <YAxis {...chartAxisProps} width={64} tickFormatter={bytesTick} />
            <Tooltip content={<ChartTooltipContent labelFormatter={tooltipLabel} valueFormatter={(v) => formatBytes(v)} />} />
            <Area
              dataKey="bandwidthBytes"
              name="Bandwidth"
              type="monotone"
              stroke={SERIES_COLOR}
              strokeWidth={2}
              fill={SERIES_COLOR}
              fillOpacity={0.1}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard
        title="API requests vs errors"
        description="Requests made with API keys and the dashboard"
        dimmed={dimmed}
        empty={allZero(series, ['apiRequests', 'apiErrors'])}
        emptyMessage="No API requests in this period."
        summary={`From ${period}: ${formatNumber(apiRequests)} API requests, ${formatNumber(apiErrors)} of them errors.`}
        table={{
          columns: ['Day', 'Requests', 'Errors'],
          rows: series.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date), formatNumber(p.apiRequests), formatNumber(p.apiErrors)] })),
        }}
      >
        <ChartContainer>
          <LineChart data={series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid {...chartGridProps} />
            <XAxis {...xAxis} />
            <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
            <Tooltip content={<ChartTooltipContent labelFormatter={tooltipLabel} valueFormatter={(v) => formatNumber(v)} />} />
            <Legend content={<ChartLegendContent />} />
            <Line
              dataKey="apiRequests"
              name="Requests"
              type="monotone"
              stroke={SERIES_COLOR}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
              isAnimationActive={false}
            />
            <Line
              dataKey="apiErrors"
              name="Errors"
              type="monotone"
              stroke={ERROR_COLOR}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
              isAnimationActive={false}
            />
          </LineChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard
        title="Assets by category"
        description="Number of assets (storage in the tooltip)"
        dimmed={dimmed}
        empty={totalAssets === 0}
        emptyMessage="No assets yet."
        summary={`${formatNumber(totalAssets)} assets: ${donut
          .filter((d) => d.value > 0)
          .map((d) => `${d.name} ${formatNumber(d.value)} (${d.detail})`)
          .join(', ')}.`}
      >
        <DonutChart data={donut} centerValue={formatCompact(totalAssets)} centerLabel="Assets" valueFormatter={(v) => formatNumber(v)} />
      </ChartCard>
    </div>
  );
}
