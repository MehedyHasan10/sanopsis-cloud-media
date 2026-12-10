'use client';

import * as React from 'react';
import { ResponsiveContainer, type LegendPayload, type TooltipPayloadEntry } from 'recharts';

import { cn } from '@/lib/utils';

/** Categorical series colors (theme-aware CSS variables from globals.css). */
const CHART_COLORS: readonly string[] = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

/** Spread onto `<XAxis>` / `<YAxis>`. */
const chartAxisProps = {
  stroke: 'var(--chart-axis)',
  fontSize: 12,
  tickLine: false,
  axisLine: false,
} as const;

/** Spread onto `<CartesianGrid>`. */
const chartGridProps = {
  stroke: 'var(--chart-grid)',
  strokeDasharray: '3 3',
  vertical: false,
} as const;

/**
 * Sizing wrapper for a Recharts chart. Give it a height via className (default `h-64`);
 * the chart fills it through `ResponsiveContainer`.
 */
function ChartContainer({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & { children: React.ReactNode }) {
  return (
    <div
      data-slot="chart"
      className={cn(
        "aspect-auto h-64 w-full min-w-0 text-xs [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
        className,
      )}
      {...props}
    >
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

function entryColor(entry: TooltipPayloadEntry): string | undefined {
  if (entry.color) return entry.color;
  const data: unknown = entry.payload;
  if (data && typeof data === 'object' && 'fill' in data && typeof data.fill === 'string') return data.fill;
  return entry.fill ?? entry.stroke;
}

function entryName(entry: TooltipPayloadEntry): string {
  if (entry.name !== undefined) return String(entry.name);
  if (typeof entry.dataKey === 'string' || typeof entry.dataKey === 'number') return String(entry.dataKey);
  return '';
}

type ChartTooltipContentProps = {
  /** Injected by Recharts. */
  active?: boolean;
  /** Injected by Recharts. */
  payload?: ReadonlyArray<TooltipPayloadEntry>;
  /** Injected by Recharts (the category / x value). */
  label?: string | number;
  className?: string;
  hideLabel?: boolean;
  /** Formats numeric values; non-numeric values are shown as-is. */
  valueFormatter?(value: number, name: string, entry: TooltipPayloadEntry): React.ReactNode;
  labelFormatter?(label: string | number, payload: ReadonlyArray<TooltipPayloadEntry>): React.ReactNode;
};

/** Usage: `<Tooltip content={<ChartTooltipContent valueFormatter={(v) => formatNumber(v)} />} />` */
function ChartTooltipContent({
  active,
  payload,
  label,
  className,
  hideLabel = false,
  valueFormatter,
  labelFormatter,
}: ChartTooltipContentProps) {
  if (!active || !payload?.length) return null;

  const items = payload.filter((entry) => entry.type !== 'none' && !entry.hide);
  const showLabel = !hideLabel && label !== undefined && label !== '';

  return (
    <div
      data-slot="chart-tooltip"
      className={cn(
        'grid min-w-32 gap-1.5 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md',
        className,
      )}
    >
      {showLabel && <div className="font-medium">{labelFormatter ? labelFormatter(label, payload) : label}</div>}
      <div className="grid gap-1">
        {items.map((entry, index) => {
          const name = entryName(entry);
          const { value } = entry;
          const formatted =
            typeof value === 'number' && valueFormatter
              ? valueFormatter(value, name, entry)
              : Array.isArray(value)
                ? value.join(' – ')
                : value;

          return (
            <div key={`${name}-${index}`} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: entryColor(entry) }}
              />
              <span className="text-muted-foreground">{name}</span>
              <span className="ml-auto pl-2 font-mono font-medium text-foreground tabular-nums">{formatted}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type ChartLegendContentProps = {
  /** Injected by Recharts. */
  payload?: ReadonlyArray<LegendPayload>;
  /** Injected by Recharts. */
  verticalAlign?: 'top' | 'middle' | 'bottom';
  className?: string;
  nameFormatter?(name: string, entry: LegendPayload): React.ReactNode;
};

/** Usage: `<Legend content={<ChartLegendContent />} />` */
function ChartLegendContent({ payload, verticalAlign = 'bottom', className, nameFormatter }: ChartLegendContentProps) {
  if (!payload?.length) return null;

  return (
    <div
      data-slot="chart-legend"
      className={cn(
        'flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs',
        verticalAlign === 'top' ? 'pb-3' : 'pt-3',
        className,
      )}
    >
      {payload
        .filter((entry) => entry.type !== 'none')
        .map((entry, index) => {
          const name = entry.value ?? '';
          return (
            <div
              key={`${name}-${index}`}
              className={cn('flex items-center gap-1.5', entry.inactive && 'opacity-50')}
            >
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: entry.color }}
              />
              <span className="text-muted-foreground">{nameFormatter ? nameFormatter(name, entry) : name}</span>
            </div>
          );
        })}
    </div>
  );
}

export {
  CHART_COLORS,
  ChartContainer,
  ChartLegendContent,
  ChartTooltipContent,
  chartAxisProps,
  chartGridProps,
  type ChartLegendContentProps,
  type ChartTooltipContentProps,
};
