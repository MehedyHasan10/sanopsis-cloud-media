'use client';

import { useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { UsageSeriesPoint } from '@cloudmedia/shared';
import {
  ChartCard,
  ERROR_COLOR,
  SERIES_COLOR,
  allZero,
  bytesTick,
  formatBucket,
  formatBucketLong,
  peakOf,
  sumBy,
} from '@/components/analytics/chart-kit';
import { ChartContainer, ChartLegendContent, ChartTooltipContent, chartAxisProps, chartGridProps } from '@/components/ui/chart';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { AnalyticsInterval, AnalyticsTimeseries } from '@/lib/api-contract-extensions';
import { formatBytes, formatCompact, formatMs, formatNumber, formatPercent } from '@/lib/utils';

export interface AnalyticsPoint extends UsageSeriesPoint {
  /** cacheHits / (cacheHits + cacheMisses) as 0-100, null without delivery traffic. */
  cacheHitPct: number | null;
  /** processingMs / processingJobs, null without jobs. */
  avgProcessingMs: number | null;
}

export function toAnalyticsPoints(points: readonly UsageSeriesPoint[]): AnalyticsPoint[] {
  return points.map((p) => {
    const lookups = p.cacheHits + p.cacheMisses;
    return {
      ...p,
      cacheHitPct: lookups > 0 ? (p.cacheHits / lookups) * 100 : null,
      avgProcessingMs: p.processingJobs > 0 ? p.processingMs / p.processingJobs : null,
    };
  });
}

const MARGIN = { top: 4, right: 4, left: 0, bottom: 0 };
const ACTIVE_DOT = { r: 4, strokeWidth: 2, stroke: 'var(--card)' };

interface ChartProps {
  points: AnalyticsPoint[];
  interval: AnalyticsInterval;
  period: string;
  dimmed?: boolean;
}

function axisFor(interval: AnalyticsInterval) {
  return {
    ...chartAxisProps,
    dataKey: 'date',
    tickFormatter: (v: string | number) => formatBucket(v, interval),
    minTickGap: 24,
    tickMargin: 8,
  } as const;
}

function bucketName(interval: AnalyticsInterval): string {
  return interval === 'day' ? 'Day' : interval === 'week' ? 'Week' : interval === 'month' ? 'Month' : 'Year';
}

function UploadsChart({ points, interval, period, dimmed }: ChartProps) {
  const [measure, setMeasure] = useState<'count' | 'bytes'>('count');
  const label = (l: string | number) => formatBucketLong(l, interval);
  const uploads = sumBy(points, (p) => p.uploads);
  const failed = sumBy(points, (p) => p.failedUploads);
  const bytes = sumBy(points, (p) => p.uploadBytes);
  return (
    <ChartCard
      title="Uploads"
      description={measure === 'count' ? 'Files uploaded (successful and failed)' : 'Volume uploaded'}
      dimmed={dimmed}
      empty={allZero(points, ['uploads', 'failedUploads', 'uploadBytes'])}
      emptyMessage="No uploads in this period."
      summary={`${period}: ${formatNumber(uploads)} successful uploads totalling ${formatBytes(bytes)}, ${formatNumber(failed)} failed.`}
      action={
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={measure}
          onValueChange={(v) => {
            if (v === 'count' || v === 'bytes') setMeasure(v);
          }}
          aria-label="Uploads measure"
        >
          <ToggleGroupItem value="count" className="px-2 text-xs">
            Files
          </ToggleGroupItem>
          <ToggleGroupItem value="bytes" className="px-2 text-xs">
            Volume
          </ToggleGroupItem>
        </ToggleGroup>
      }
      table={{
        columns: [bucketName(interval), 'Successful', 'Failed', 'Volume'],
        rows: points.map((p) => ({
          key: p.date,
          cells: [formatBucketLong(p.date, interval), formatNumber(p.uploads), formatNumber(p.failedUploads), formatBytes(p.uploadBytes)],
        })),
      }}
    >
      <ChartContainer>
        {measure === 'count' ? (
          <BarChart data={points} margin={MARGIN}>
            <CartesianGrid {...chartGridProps} />
            <XAxis {...axisFor(interval)} />
            <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={<ChartTooltipContent labelFormatter={label} valueFormatter={(v) => formatNumber(v)} />} />
            <Legend content={<ChartLegendContent />} />
            <Bar dataKey="uploads" name="Successful" stackId="u" fill={SERIES_COLOR} stroke="var(--card)" strokeWidth={1} maxBarSize={24} isAnimationActive={false} />
            <Bar
              dataKey="failedUploads"
              name="Failed"
              stackId="u"
              fill={ERROR_COLOR}
              stroke="var(--card)"
              strokeWidth={1}
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            />
          </BarChart>
        ) : (
          <BarChart data={points} margin={MARGIN}>
            <CartesianGrid {...chartGridProps} />
            <XAxis {...axisFor(interval)} />
            <YAxis {...chartAxisProps} width={64} tickFormatter={bytesTick} />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={<ChartTooltipContent labelFormatter={label} valueFormatter={(v) => formatBytes(v)} />} />
            <Bar dataKey="uploadBytes" name="Volume" fill={SERIES_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          </BarChart>
        )}
      </ChartContainer>
    </ChartCard>
  );
}

function BandwidthChart({ points, interval, period, dimmed }: ChartProps) {
  const total = sumBy(points, (p) => p.bandwidthBytes);
  const peak = peakOf(points, (p) => p.bandwidthBytes);
  return (
    <ChartCard
      title="Bandwidth"
      description="Bytes delivered"
      dimmed={dimmed}
      empty={allZero(points, ['bandwidthBytes'])}
      emptyMessage="No delivery traffic in this period."
      summary={`${period}: ${formatBytes(total)} delivered.${peak ? ` Peak ${formatBytes(peak.bandwidthBytes)} in ${formatBucketLong(peak.date, interval)}.` : ''}`}
      table={{
        columns: [bucketName(interval), 'Bandwidth', 'Requests', 'Downloads'],
        rows: points.map((p) => ({
          key: p.date,
          cells: [formatBucketLong(p.date, interval), formatBytes(p.bandwidthBytes), formatNumber(p.requests), formatNumber(p.downloads)],
        })),
      }}
    >
      <ChartContainer>
        <AreaChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={64} tickFormatter={bytesTick} />
          <Tooltip content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatBytes(v)} />} />
          <Area
            dataKey="bandwidthBytes"
            name="Bandwidth"
            type="monotone"
            stroke={SERIES_COLOR}
            strokeWidth={2}
            fill={SERIES_COLOR}
            fillOpacity={0.1}
            activeDot={ACTIVE_DOT}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </ChartCard>
  );
}

function ApiRequestsChart({ points, interval, period, dimmed }: ChartProps) {
  const requests = sumBy(points, (p) => p.apiRequests);
  const errors = sumBy(points, (p) => p.apiErrors);
  return (
    <ChartCard
      title="API requests"
      description="Requests and errors (API keys and dashboard)"
      dimmed={dimmed}
      empty={allZero(points, ['apiRequests', 'apiErrors'])}
      emptyMessage="No API requests in this period."
      summary={`${period}: ${formatNumber(requests)} API requests, ${formatNumber(errors)} errors.`}
      table={{
        columns: [bucketName(interval), 'Requests', 'Errors'],
        rows: points.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date, interval), formatNumber(p.apiRequests), formatNumber(p.apiErrors)] })),
      }}
    >
      <ChartContainer>
        <LineChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
          <Tooltip content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatNumber(v)} />} />
          <Legend content={<ChartLegendContent />} />
          <Line dataKey="apiRequests" name="Requests" type="monotone" stroke={SERIES_COLOR} strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
          <Line dataKey="apiErrors" name="Errors" type="monotone" stroke={ERROR_COLOR} strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
        </LineChart>
      </ChartContainer>
    </ChartCard>
  );
}

function TransformationsChart({ points, interval, period, dimmed }: ChartProps) {
  const total = sumBy(points, (p) => p.transformations);
  return (
    <ChartCard
      title="Transformations"
      description="Derivatives rendered (cache misses)"
      dimmed={dimmed}
      empty={allZero(points, ['transformations'])}
      emptyMessage="No transformations rendered in this period."
      summary={`${period}: ${formatNumber(total)} transformations rendered.`}
      table={{
        columns: [bucketName(interval), 'Transformations'],
        rows: points.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date, interval), formatNumber(p.transformations)] })),
      }}
    >
      <ChartContainer>
        <BarChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
            content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatNumber(v)} />}
          />
          <Bar dataKey="transformations" name="Transformations" fill={SERIES_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}

function CacheHitChart({ points, interval, period, dimmed }: ChartProps) {
  const hits = sumBy(points, (p) => p.cacheHits);
  const misses = sumBy(points, (p) => p.cacheMisses);
  const overall = hits + misses > 0 ? (hits / (hits + misses)) * 100 : null;
  return (
    <ChartCard
      title="Cache hit ratio"
      description="Share of delivery requests served from cache"
      dimmed={dimmed}
      empty={points.every((p) => p.cacheHitPct === null)}
      emptyMessage="No delivery traffic in this period."
      summary={`${period}: overall cache hit ratio ${formatPercent(overall)} (${formatNumber(hits)} hits, ${formatNumber(misses)} misses).`}
      table={{
        columns: [bucketName(interval), 'Hit ratio', 'Hits', 'Misses'],
        rows: points.map((p) => ({
          key: p.date,
          cells: [formatBucketLong(p.date, interval), formatPercent(p.cacheHitPct), formatNumber(p.cacheHits), formatNumber(p.cacheMisses)],
        })),
      }}
    >
      <ChartContainer>
        <LineChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={44} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} />
          <Tooltip content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatPercent(v)} />} />
          <Line
            dataKey="cacheHitPct"
            name="Hit ratio"
            type="monotone"
            stroke={SERIES_COLOR}
            strokeWidth={2}
            dot={false}
            activeDot={ACTIVE_DOT}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </ChartCard>
  );
}

function FailedRequestsChart({ points, interval, period, dimmed }: ChartProps) {
  const failed = sumBy(points, (p) => p.failedRequests);
  const requests = sumBy(points, (p) => p.requests);
  return (
    <ChartCard
      title="Failed requests"
      description="Delivery requests that returned an error"
      dimmed={dimmed}
      empty={allZero(points, ['failedRequests'])}
      emptyMessage="No failed requests in this period."
      summary={`${period}: ${formatNumber(failed)} failed requests out of ${formatNumber(requests)}.`}
      table={{
        columns: [bucketName(interval), 'Failed', 'Requests'],
        rows: points.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date, interval), formatNumber(p.failedRequests), formatNumber(p.requests)] })),
      }}
    >
      <ChartContainer>
        <BarChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={44} allowDecimals={false} tickFormatter={(v: number) => formatCompact(v)} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
            content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatNumber(v)} />}
          />
          <Bar dataKey="failedRequests" name="Failed requests" fill={ERROR_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}

function ProcessingTimeChart({ points, interval, period, dimmed }: ChartProps) {
  const jobs = sumBy(points, (p) => p.processingJobs);
  const ms = sumBy(points, (p) => p.processingMs);
  return (
    <ChartCard
      title="Processing time"
      description="Average duration per processing job"
      dimmed={dimmed}
      empty={points.every((p) => p.avgProcessingMs === null)}
      emptyMessage="No processing jobs in this period."
      summary={`${period}: ${formatNumber(jobs)} processing jobs, ${formatMs(jobs > 0 ? ms / jobs : null)} on average.`}
      table={{
        columns: [bucketName(interval), 'Average', 'Jobs', 'Failed'],
        rows: points.map((p) => ({
          key: p.date,
          cells: [formatBucketLong(p.date, interval), formatMs(p.avgProcessingMs), formatNumber(p.processingJobs), formatNumber(p.failedJobs)],
        })),
      }}
    >
      <ChartContainer>
        <LineChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={56} tickFormatter={(v: number) => formatMs(v)} />
          <Tooltip content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatMs(v)} />} />
          <Line
            dataKey="avgProcessingMs"
            name="Average"
            type="monotone"
            stroke={SERIES_COLOR}
            strokeWidth={2}
            dot={false}
            activeDot={ACTIVE_DOT}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </ChartCard>
  );
}

function StorageGrowthChart({ points, interval, period, dimmed }: ChartProps) {
  const known = points.filter((p) => p.storageBytes !== null);
  const first = known[0]?.storageBytes ?? null;
  const last = known[known.length - 1]?.storageBytes ?? null;
  return (
    <ChartCard
      title="Storage growth"
      description="Stored bytes over time"
      dimmed={dimmed}
      empty={known.length === 0}
      emptyMessage="No storage snapshots in this period."
      summary={
        first !== null && last !== null
          ? `${period}: storage went from ${formatBytes(first)} to ${formatBytes(last)}.`
          : `${period}: no storage snapshots.`
      }
      table={{
        columns: [bucketName(interval), 'Storage'],
        rows: points.map((p) => ({ key: p.date, cells: [formatBucketLong(p.date, interval), p.storageBytes === null ? '—' : formatBytes(p.storageBytes)] })),
      }}
    >
      <ChartContainer>
        <AreaChart data={points} margin={MARGIN}>
          <CartesianGrid {...chartGridProps} />
          <XAxis {...axisFor(interval)} />
          <YAxis {...chartAxisProps} width={64} tickFormatter={bytesTick} />
          <Tooltip content={<ChartTooltipContent labelFormatter={(l) => formatBucketLong(l, interval)} valueFormatter={(v) => formatBytes(v)} />} />
          <Area
            dataKey="storageBytes"
            name="Storage"
            type="monotone"
            stroke={SERIES_COLOR}
            strokeWidth={2}
            fill={SERIES_COLOR}
            fillOpacity={0.1}
            connectNulls
            activeDot={ACTIVE_DOT}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </ChartCard>
  );
}

export function AnalyticsCharts({ data, dimmed }: { data: AnalyticsTimeseries; dimmed?: boolean }) {
  const points = toAnalyticsPoints(data.points);
  const period = `${formatBucketLong(data.from)} to ${formatBucketLong(data.to)}`;
  const props: ChartProps = { points, interval: data.interval, period, dimmed };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <UploadsChart {...props} />
      <BandwidthChart {...props} />
      <ApiRequestsChart {...props} />
      <TransformationsChart {...props} />
      <CacheHitChart {...props} />
      <FailedRequestsChart {...props} />
      <ProcessingTimeChart {...props} />
      <StorageGrowthChart {...props} />
    </div>
  );
}
