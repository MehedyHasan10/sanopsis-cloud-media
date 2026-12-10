'use client';

import type { ReactNode } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Cpu,
  Files,
  FolderKanban,
  Gauge,
  HardDrive,
  Network,
  Server,
  Users,
  Wand2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { CATEGORY_ICONS } from '@/components/common/asset-thumb';
import { StatCard } from '@/components/common/stat-card';
import { QuotaMeter, percentOf, quotaTone } from '@/components/analytics/chart-kit';
import { Progress } from '@/components/ui/progress';
import type { DashboardOverview } from '@/lib/api-contract-extensions';
import { formatBytes, formatCompact, formatNumber, formatPercent } from '@/lib/utils';

interface CardSpec {
  key: string;
  label: string;
  icon: LucideIcon;
  value: (d: DashboardOverview) => ReactNode;
  hint?: (d: DashboardOverview) => ReactNode;
  extra?: (d: DashboardOverview) => ReactNode;
  /** Hidden when this returns false (once data is loaded). */
  visible?: (d: DashboardOverview) => boolean;
}

const exact = (n: number) => <span title={formatNumber(n)}>{formatCompact(n)}</span>;

const WORKSPACE: CardSpec[] = [
  { key: 'users', label: 'Users', icon: Users, value: (d) => exact(d.totals.users) },
  { key: 'orgs', label: 'Organizations', icon: Building2, value: (d) => exact(d.totals.organizations) },
  { key: 'projects', label: 'Projects', icon: FolderKanban, value: (d) => exact(d.totals.projects) },
  {
    key: 'assets',
    label: 'Assets',
    icon: Files,
    value: (d) => exact(d.totals.assets),
    hint: (d) => `${formatNumber(d.totals.archives)} archives · ${formatNumber(d.totals.trashedAssets)} in trash`,
  },
  { key: 'images', label: 'Images', icon: CATEGORY_ICONS.IMAGE, value: (d) => exact(d.totals.images) },
  { key: 'videos', label: 'Videos', icon: CATEGORY_ICONS.VIDEO, value: (d) => exact(d.totals.videos) },
  { key: 'documents', label: 'Documents', icon: CATEGORY_ICONS.DOCUMENT, value: (d) => exact(d.totals.documents) },
  { key: 'audio', label: 'Audio', icon: CATEGORY_ICONS.AUDIO, value: (d) => exact(d.totals.audio) },
];

const CAPACITY: CardSpec[] = [
  {
    key: 'storage',
    label: 'Storage used',
    icon: HardDrive,
    value: (d) => formatBytes(d.storage.usedBytes),
    hint: (d) =>
      d.storage.quotaBytes > 0 && d.storage.availableBytes !== null
        ? `${formatBytes(Math.max(0, d.storage.availableBytes))} available`
        : 'Unlimited quota',
    extra: (d) => <QuotaMeter used={d.storage.usedBytes} quota={d.storage.quotaBytes} label="Storage used of quota" className="mt-3" />,
  },
  {
    key: 'disk',
    label: 'Disk free',
    icon: Server,
    visible: (d) => d.storage.diskCapacityBytes !== null && d.storage.diskFreeBytes !== null,
    value: (d) => formatBytes(d.storage.diskFreeBytes ?? 0),
    hint: (d) => `of ${formatBytes(d.storage.diskCapacityBytes ?? 0)} disk capacity`,
    extra: (d) => {
      const capacity = d.storage.diskCapacityBytes ?? 0;
      const used = Math.max(0, capacity - (d.storage.diskFreeBytes ?? 0));
      const percent = percentOf(used, capacity);
      return percent === null ? null : (
        <div className="mt-3 space-y-1">
          <Progress
            value={Math.min(100, percent)}
            indicatorClassName={quotaTone(percent)}
            aria-label="Disk used"
            aria-valuetext={`${formatBytes(used)} of ${formatBytes(capacity)} used`}
          />
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatBytes(used)} used · {formatPercent(percent)}
          </p>
        </div>
      );
    },
  },
  {
    key: 'bandwidth',
    label: 'Bandwidth',
    icon: Network,
    value: (d) => formatBytes(d.bandwidthBytes),
    hint: () => 'Delivered in the selected range',
    extra: (d) => (
      <div className="mt-3 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">This month</p>
        <QuotaMeter used={d.bandwidthMonth.usedBytes} quota={d.bandwidthMonth.quotaBytes} label="Bandwidth this month of quota" />
      </div>
    ),
  },
];

const ACTIVITY: CardSpec[] = [
  {
    key: 'api',
    label: 'API requests today',
    icon: Activity,
    value: (d) => exact(d.apiRequestsToday),
    hint: () => 'API keys and dashboard, UTC day',
  },
  {
    key: 'uploads-ok',
    label: 'Successful uploads',
    icon: CheckCircle2,
    value: (d) => exact(d.uploads.successful),
    hint: (d) => `${formatBytes(d.uploads.bytes)} uploaded`,
  },
  {
    key: 'uploads-failed',
    label: 'Failed uploads',
    icon: XCircle,
    value: (d) => exact(d.uploads.failed),
    hint: (d) => {
      const attempts = d.uploads.successful + d.uploads.failed;
      return attempts > 0 ? `${formatPercent((d.uploads.failed / attempts) * 100)} of upload attempts` : 'No upload attempts';
    },
  },
  {
    key: 'jobs',
    label: 'Processing jobs',
    icon: Cpu,
    value: (d) => exact(d.jobs.queued + d.jobs.active),
    hint: (d) => `${formatNumber(d.jobs.queued)} queued · ${formatNumber(d.jobs.active)} active · ${formatNumber(d.jobs.failed)} failed`,
  },
  {
    key: 'transformations',
    label: 'Active transformations',
    icon: Wand2,
    value: (d) => exact(d.activeTransformations),
    hint: (d) => `${formatNumber(d.transformations)} derivatives generated`,
  },
  {
    key: 'cache',
    label: 'Cache hit ratio',
    icon: Gauge,
    value: (d) => (d.cacheHitRatio === null ? '—' : formatPercent(d.cacheHitRatio * 100)),
    hint: (d) => (d.cacheHitRatio === null ? 'No delivery traffic in range' : 'Delivery requests served from cache'),
  },
];

function StatGroup({
  title,
  specs,
  data,
  loading,
  gridClassName,
}: {
  title: string;
  specs: CardSpec[];
  data: DashboardOverview | undefined;
  loading: boolean;
  gridClassName: string;
}) {
  const shown = data ? specs.filter((s) => !s.visible || s.visible(data)) : specs;
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <div className={gridClassName}>
        {shown.map((spec) => (
          <StatCard
            key={spec.key}
            label={spec.label}
            icon={spec.icon}
            loading={loading || !data}
            value={data ? spec.value(data) : null}
            hint={data && spec.hint ? spec.hint(data) : undefined}
          >
            {data && !loading && spec.extra ? spec.extra(data) : null}
          </StatCard>
        ))}
      </div>
    </section>
  );
}

export function OverviewStats({ data, loading }: { data: DashboardOverview | undefined; loading: boolean }) {
  return (
    <div className="space-y-6">
      <StatGroup title="Workspace" specs={WORKSPACE} data={data} loading={loading} gridClassName="grid grid-cols-2 gap-3 md:grid-cols-4" />
      <StatGroup
        title="Capacity"
        specs={CAPACITY}
        data={data}
        loading={loading}
        gridClassName="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
      />
      <StatGroup title="Activity" specs={ACTIVITY} data={data} loading={loading} gridClassName="grid grid-cols-2 gap-3 lg:grid-cols-3" />
    </div>
  );
}
