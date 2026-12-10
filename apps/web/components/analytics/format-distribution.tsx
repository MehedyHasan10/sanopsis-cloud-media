'use client';

import { CATEGORY_LABELS } from '@cloudmedia/shared';
import { ChartCard, DonutChart, OTHER_COLOR, RANKED_COLORS, sumBy, type DonutDatum } from '@/components/analytics/chart-kit';
import type { FormatDistributionRow } from '@/lib/api-contract-extensions';
import { formatBytes, formatCompact, formatNumber, formatPercent } from '@/lib/utils';

/** Formats shown as their own slice; the rest folds into "Other" (<= 6 slices). */
const MAX_SLICES = 5;

export function FormatDistributionCard({
  rows,
  loading,
  error,
  onRetry,
  dimmed,
}: {
  rows: FormatDistributionRow[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  dimmed?: boolean;
}) {
  const sorted = (rows ?? []).filter((r) => r.count > 0).sort((a, b) => b.count - a.count || b.bytes - a.bytes);
  const totalCount = sumBy(sorted, (r) => r.count);
  const head = sorted.slice(0, MAX_SLICES);
  const tail = sorted.slice(MAX_SLICES);

  const slices: DonutDatum[] = head.map((r, i) => ({
    key: `${r.category}-${r.format}`,
    name: r.format.toUpperCase(),
    value: r.count,
    fill: RANKED_COLORS[i] ?? OTHER_COLOR,
    detail: formatBytes(r.bytes),
  }));
  if (tail.length > 0) {
    slices.push({
      key: 'other',
      name: `Other (${tail.length} formats)`,
      value: sumBy(tail, (r) => r.count),
      fill: OTHER_COLOR,
      detail: formatBytes(sumBy(tail, (r) => r.bytes)),
    });
  }

  return (
    <ChartCard
      title="Format distribution"
      description="Stored assets by file format (not limited to the date range)"
      loading={loading}
      error={error}
      onRetry={onRetry}
      dimmed={dimmed}
      empty={totalCount === 0}
      emptyMessage="No assets stored yet."
      summary={`${formatNumber(totalCount)} assets across ${sorted.length} formats. ${slices.map((s) => `${s.name}: ${formatNumber(s.value)}`).join(', ')}.`}
      table={{
        columns: ['Format', 'Category', 'Assets', 'Storage', 'Share'],
        rows: sorted.map((r) => ({
          key: `${r.category}-${r.format}`,
          cells: [
            <span key="f" className="font-mono uppercase">
              {r.format}
            </span>,
            CATEGORY_LABELS[r.category] ?? r.category,
            formatNumber(r.count),
            formatBytes(r.bytes),
            formatPercent(totalCount > 0 ? (r.count / totalCount) * 100 : null),
          ],
        })),
      }}
    >
      <DonutChart data={slices} centerValue={formatCompact(totalCount)} centerLabel="Assets" valueFormatter={(v) => formatNumber(v)} />
    </ChartCard>
  );
}
