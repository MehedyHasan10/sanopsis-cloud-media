'use client';

import { useId, useState, type ReactNode } from 'react';
import { format, isValid, parseISO } from 'date-fns';
import { AlertTriangle, BarChart3, CheckCircle2, OctagonAlert, Table2 } from 'lucide-react';
import { Pie, PieChart, Tooltip } from 'recharts';
import type { AssetCategory } from '@cloudmedia/shared';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CHART_COLORS, ChartContainer, ChartTooltipContent } from '@/components/ui/chart';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AnalyticsInterval, DiskUsage } from '@/lib/api-contract-extensions';
import { cn, formatBytes, formatPercent } from '@/lib/utils';

// =================================================================================================
// Colors
// =================================================================================================

/** Single-series charts always use slot 1. */
export const SERIES_COLOR = CHART_COLORS[0] ?? 'var(--chart-1)';
/** Failures / errors carry meaning (bad), so they use the destructive status token. */
export const ERROR_COLOR = 'var(--destructive)';

export const CATEGORY_ORDER: readonly AssetCategory[] = ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'ARCHIVE'];

/**
 * Category → chart slot. Fixed per entity (never by rank). Around a donut in CATEGORY_ORDER the
 * neighbouring slots are 1-5-3-4-2(-1), an order validated for colour-vision-deficiency separation;
 * slices are also separated by a 2px surface gap and always come with a labelled legend.
 */
export const CATEGORY_COLORS: Record<AssetCategory, string> = {
  IMAGE: CHART_COLORS[0] ?? 'var(--chart-1)',
  VIDEO: CHART_COLORS[4] ?? 'var(--chart-5)',
  AUDIO: CHART_COLORS[2] ?? 'var(--chart-3)',
  DOCUMENT: CHART_COLORS[3] ?? 'var(--chart-4)',
  ARCHIVE: CHART_COLORS[1] ?? 'var(--chart-2)',
};

/** Slot order for ranked part-to-whole charts (same validated neighbour order). */
export const RANKED_COLORS: readonly string[] = [0, 4, 2, 3, 1].map((i) => CHART_COLORS[i] ?? `var(--chart-${i + 1})`);
export const OTHER_COLOR = 'var(--muted-foreground)';

// =================================================================================================
// Dates & data helpers
// =================================================================================================

/** Parses a bucket date. Plain dates (and midnight-UTC timestamps) are read as calendar days. */
export function parseBucket(value: string): Date | null {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
  const date = parseISO(day ?? value);
  return isValid(date) ? date : null;
}

/** Short axis label for a bucket. */
export function formatBucket(value: string | number, interval: AnalyticsInterval = 'day'): string {
  const date = parseBucket(String(value));
  if (!date) return String(value);
  switch (interval) {
    case 'month':
      return format(date, 'MMM yyyy');
    case 'year':
      return format(date, 'yyyy');
    default:
      return format(date, 'MMM d');
  }
}

/** Tooltip / table label for a bucket. */
export function formatBucketLong(value: string | number, interval: AnalyticsInterval = 'day'): string {
  const date = parseBucket(String(value));
  if (!date) return String(value);
  switch (interval) {
    case 'week':
      return `Week of ${format(date, 'MMM d, yyyy')}`;
    case 'month':
      return format(date, 'MMMM yyyy');
    case 'year':
      return format(date, 'yyyy');
    default:
      return format(date, 'EEE, MMM d, yyyy');
  }
}

/** True when every value of every key is 0 / null (renders an empty state instead of a flat chart). */
export function allZero<T>(points: readonly T[], keys: ReadonlyArray<keyof T>): boolean {
  return points.every((p) => keys.every((k) => {
    const v = p[k];
    return v === null || v === undefined || v === 0;
  }));
}

export function sumBy<T>(points: readonly T[], pick: (p: T) => number | null | undefined): number {
  let total = 0;
  for (const p of points) total += pick(p) ?? 0;
  return total;
}

/** Point with the largest value (for accessible summaries). */
export function peakOf<T>(points: readonly T[], pick: (p: T) => number | null | undefined): T | null {
  let best: T | null = null;
  let bestValue = -Infinity;
  for (const p of points) {
    const v = pick(p);
    if (v !== null && v !== undefined && v > bestValue) {
      best = p;
      bestValue = v;
    }
  }
  return bestValue > 0 ? best : null;
}

/** Axis tick for byte values (no decimals to keep ticks short). */
export const bytesTick = (value: number) => formatBytes(value, 0);

// =================================================================================================
// Chart card
// =================================================================================================

export interface ChartTable {
  columns: string[];
  rows: Array<{ key: string; cells: ReactNode[] }>;
}

/**
 * Card wrapper shared by every chart: heading, accessible summary, independent loading / error /
 * empty states, and a "table view" twin of the plotted data.
 */
export function ChartCard({
  title,
  description,
  summary,
  action,
  loading,
  error,
  onRetry,
  empty,
  emptyMessage = 'No activity in this period.',
  table,
  dimmed,
  className,
  bodyClassName,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** Screen-reader summary of what the chart shows. */
  summary?: string;
  action?: ReactNode;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: boolean;
  emptyMessage?: string;
  table?: ChartTable;
  /** Fades the chart while a new range is loading (keeps the previous render, no skeleton flash). */
  dimmed?: boolean;
  className?: string;
  /** Layout classes for the content wrapper (e.g. a chart + table grid). */
  bodyClassName?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const ready = !loading && !error && !empty;
  const showTable = ready && view === 'table' && !!table;

  let body: ReactNode;
  if (loading) body = <Skeleton className="h-64 w-full" />;
  else if (error) body = <ErrorState error={error} onRetry={onRetry} compact className="h-64" />;
  else if (empty)
    body = (
      <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-center text-sm text-muted-foreground">
        <BarChart3 className="size-5" aria-hidden />
        <p>{emptyMessage}</p>
      </div>
    );
  else if (showTable && table)
    body = (
      <div className="h-64 overflow-auto rounded-md border">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              {table.columns.map((c, i) => (
                <TableHead key={c} className={cn(i > 0 && 'text-right')}>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row) => (
              <TableRow key={row.key}>
                {row.cells.map((cell, i) => (
                  <TableCell key={i} className={cn('py-1.5', i > 0 && 'text-right tabular-nums')}>
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  else
    body = (
      <>
        {summary ? <p className="sr-only">{summary}</p> : null}
        <div className={cn('transition-opacity', dimmed && 'opacity-60', bodyClassName)}>
          {children}
        </div>
      </>
    );

  return (
    <Card role="region" aria-labelledby={headingId} className={cn('min-w-0 gap-4', className)}>
      <CardHeader>
        <CardTitle>
          <h2 id={headingId} className="text-base font-semibold">
            {title}
          </h2>
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
        {action || table ? (
          <CardAction className="flex items-center gap-1.5">
            {action}
            {table ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={!ready}
                aria-pressed={view === 'table'}
                aria-label={view === 'table' ? `Show ${title} as a chart` : `Show ${title} as a table`}
                title={view === 'table' ? 'Show chart' : 'Show table'}
                onClick={() => setView((v) => (v === 'table' ? 'chart' : 'table'))}
              >
                {view === 'table' ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
              </Button>
            ) : null}
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

// =================================================================================================
// Donut with a labelled legend (part-to-whole, <= 6 slices)
// =================================================================================================

export interface DonutDatum {
  key: string;
  name: string;
  value: number;
  fill: string;
  /** Secondary measure shown in the tooltip and legend (e.g. bytes). */
  detail?: string;
}

function isDonutDatum(value: unknown): value is DonutDatum {
  return !!value && typeof value === 'object' && 'key' in value && 'name' in value && 'value' in value;
}

export function DonutChart({
  data,
  centerValue,
  centerLabel,
  valueFormatter,
  className,
}: {
  data: DonutDatum[];
  centerValue: string;
  centerLabel: string;
  valueFormatter: (value: number) => string;
  className?: string;
}) {
  const total = sumBy(data, (d) => d.value);
  const visible = data.filter((d) => d.value > 0);
  return (
    <div className={cn('grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]', className)}>
      <div className="relative">
        <ChartContainer className="h-56">
          <PieChart>
            <Tooltip
              content={
                <ChartTooltipContent
                  hideLabel
                  valueFormatter={(v, _name, entry) => {
                    const datum: unknown = entry.payload;
                    const detail = isDonutDatum(datum) && datum.detail ? ` · ${datum.detail}` : '';
                    return `${valueFormatter(v)}${detail}`;
                  }}
                />
              }
            />
            <Pie
              data={visible}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="92%"
              stroke="var(--card)"
              strokeWidth={2}
              isAnimationActive={false}
            />
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl font-semibold tracking-tight">{centerValue}</span>
          <span className="text-xs text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="grid gap-1.5 text-sm" aria-label={`${centerLabel} breakdown`}>
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-2">
            <span aria-hidden className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: d.fill }} />
            <span className="min-w-0 flex-1 truncate">{d.name}</span>
            <span className="font-medium tabular-nums">{valueFormatter(d.value)}</span>
            <span className="w-14 text-right text-xs text-muted-foreground tabular-nums">
              {total > 0 ? formatPercent((d.value / total) * 100) : '—'}
            </span>
            {d.detail ? <span className="hidden w-20 text-right text-xs text-muted-foreground tabular-nums sm:inline">{d.detail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

// =================================================================================================
// Quota & disk meters
// =================================================================================================

export function percentOf(used: number, quota: number): number | null {
  return quota > 0 ? (used / quota) * 100 : null;
}

/** Progress colour by fill level (status meaning: plenty / getting full / nearly full). */
export function quotaTone(percent: number | null): string {
  if (percent === null) return 'bg-primary';
  if (percent >= 90) return 'bg-destructive';
  if (percent >= 75) return 'bg-warning';
  return 'bg-primary';
}

/** Used vs quota bar. Quota 0 = unlimited (no bar, "Unlimited" label). */
export function QuotaMeter({
  used,
  quota,
  label,
  formatter = formatBytes,
  className,
}: {
  used: number;
  quota: number;
  label: string;
  formatter?: (value: number) => string;
  className?: string;
}) {
  const percent = percentOf(used, quota);
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      {percent !== null ? (
        <Progress
          value={Math.min(100, percent)}
          indicatorClassName={quotaTone(percent)}
          aria-label={label}
          aria-valuetext={`${formatter(used)} of ${formatter(quota)} (${formatPercent(percent)})`}
        />
      ) : null}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span className="truncate">{percent !== null ? `${formatter(used)} of ${formatter(quota)}` : `${formatter(used)} used`}</span>
        <span className="shrink-0">{percent !== null ? formatPercent(percent) : 'Unlimited'}</span>
      </div>
    </div>
  );
}

const DISK_TONE: Record<DiskUsage['status'], { bar: string; badge: 'success' | 'warning' | 'destructive'; label: string; icon: typeof CheckCircle2 }> = {
  ok: { bar: 'bg-success', badge: 'success', label: 'Healthy', icon: CheckCircle2 },
  warning: { bar: 'bg-warning', badge: 'warning', label: 'Warning', icon: AlertTriangle },
  critical: { bar: 'bg-destructive', badge: 'destructive', label: 'Critical', icon: OctagonAlert },
};

export function DiskStatusBadge({ status, className }: { status: DiskUsage['status']; className?: string }) {
  const tone = DISK_TONE[status] ?? DISK_TONE.ok;
  const Icon = tone.icon;
  return (
    <Badge variant={tone.badge} className={className}>
      <Icon aria-hidden />
      {tone.label}
    </Badge>
  );
}

/** One host filesystem: path, status badge, used/total bar coloured by status. */
export function DiskMeter({ disk, className }: { disk: DiskUsage; className?: string }) {
  const tone = DISK_TONE[disk.status] ?? DISK_TONE.ok;
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-xs" title={disk.path}>
          {disk.path}
        </span>
        <DiskStatusBadge status={disk.status} />
      </div>
      <Progress
        value={Math.min(100, disk.percent)}
        indicatorClassName={tone.bar}
        aria-label={`Disk ${disk.path}`}
        aria-valuetext={`${formatBytes(disk.usedBytes)} of ${formatBytes(disk.totalBytes)} used (${formatPercent(disk.percent)}), ${tone.label}`}
      />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span className="truncate">
          {formatBytes(disk.usedBytes)} of {formatBytes(disk.totalBytes)}
        </span>
        <span className="shrink-0">{formatBytes(disk.freeBytes)} free</span>
      </div>
    </div>
  );
}
