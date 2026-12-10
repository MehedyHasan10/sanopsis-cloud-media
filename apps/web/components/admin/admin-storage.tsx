'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Building2, Database, Gauge, HardDrive, Images, Info, RefreshCw, Settings } from 'lucide-react';
import type { AdminStorageReport } from '@/lib/api-contract-extensions';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CHART_COLORS, ChartContainer, ChartTooltipContent, chartAxisProps, chartGridProps } from '@/components/ui/chart';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatNumber } from '@/lib/utils';
import { DiskBar, formatQuota, levelIndicatorClass, TableCard, UsageMeter, usagePercent } from './admin-shared';

export function AdminStorage() {
  const report = useQuery({
    queryKey: qk.admin.section('storage'),
    queryFn: ({ signal }) => api.get<AdminStorageReport>('/admin/storage', { signal }),
  });
  const data = report.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Storage"
        description="Host disks, capacity allocation, object storage usage and per-organization consumption."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void report.refetch()} loading={report.isFetching}>
              {!report.isFetching ? <RefreshCw className="size-4" /> : null} Refresh
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin/settings?tab=storage">
                <Settings className="size-4" /> Allocation settings
              </Link>
            </Button>
          </>
        }
      />

      {report.isError && !data ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <>
          <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Storage used"
              icon={Database}
              loading={!data}
              value={data ? formatBytes(data.totals.storageUsedBytes) : ''}
              hint={data ? `of ${formatQuota(data.totals.storageQuotaBytes)} allocated in quotas` : undefined}
            />
            <StatCard
              label="Bandwidth this month"
              icon={Gauge}
              loading={!data}
              value={data ? formatBytes(data.totals.bandwidthBytesThisMonth) : ''}
              hint="Delivery egress since the 1st (UTC)"
            />
            <StatCard label="Stored assets" icon={Images} loading={!data} value={data ? formatNumber(data.totals.assets) : ''} hint="Non-deleted originals" />
            <StatCard
              label="Organizations"
              icon={Building2}
              loading={!data}
              value={data ? formatNumber(data.organizations.length) : ''}
              hint="With stored data or quotas"
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <HardDrive className="size-4 text-muted-foreground" aria-hidden /> Disks
                </CardTitle>
                <CardDescription>Monitored file systems. Status follows the warning / critical thresholds.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {!data ? (
                  <>
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </>
                ) : data.disks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No disks reported.</p>
                ) : (
                  data.disks.map((disk) => <DiskBar key={disk.path} disk={disk} />)
                )}
              </CardContent>
            </Card>

            <AllocationCard data={data} />
          </div>

          <PrefixCard data={data} />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="size-4 text-muted-foreground" aria-hidden /> Organizations
              </CardTitle>
              <CardDescription>Storage and this month&apos;s bandwidth against each organization&apos;s effective quota.</CardDescription>
            </CardHeader>
            <CardContent>
              {!data ? (
                <Skeleton className="h-40 w-full" />
              ) : data.organizations.length === 0 ? (
                <EmptyState icon={Building2} title="No organizations" description="Organizations appear here once they are created." />
              ) : (
                <TableCard>
                  <Table>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead>Organization</TableHead>
                        <TableHead>Storage</TableHead>
                        <TableHead>Bandwidth (month)</TableHead>
                        <TableHead className="w-28">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...data.organizations]
                        .sort((a, b) => b.storageUsedBytes - a.storageUsedBytes)
                        .map((org) => (
                          <TableRow key={org.organizationId}>
                            <TableCell className="max-w-[16rem] truncate font-medium">{org.name}</TableCell>
                            <TableCell>
                              <UsageMeter used={org.storageUsedBytes} quota={org.storageQuotaBytes} label={`${org.name} storage`} />
                            </TableCell>
                            <TableCell>
                              <UsageMeter used={org.bandwidthBytesThisMonth} quota={org.bandwidthQuotaBytes} label={`${org.name} bandwidth`} />
                            </TableCell>
                            <TableCell className="text-right">
                              <Button variant="ghost" size="sm" asChild>
                                <Link href={`/admin/organizations?q=${encodeURIComponent(org.name)}&edit=${encodeURIComponent(org.organizationId)}`}>
                                  Edit quotas
                                </Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                    </TableBody>
                  </Table>
                </TableCard>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="size-4 text-muted-foreground" aria-hidden /> How quotas and bandwidth are allocated
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm text-muted-foreground md:grid-cols-3">
              <div className="space-y-1">
                <p className="font-medium text-foreground">Storage quotas</p>
                <p>
                  An organization&apos;s effective quota is its override, or its plan&apos;s quota when no override is set. Every project
                  (and environment) also has its own quota; uploads are rejected when either limit would be exceeded. 0 means unlimited.
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-medium text-foreground">Bandwidth</p>
                <p>
                  Bandwidth is the bytes served by the delivery origin, counted per project and summed per organization for the current
                  calendar month (UTC). When a monthly quota is exhausted, delivery answers with 429 until the next month or until the quota is
                  raised.
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-medium text-foreground">Disk allocation</p>
                <p>
                  Originals, derived renditions and temporary uploads each have a capacity cap on the host, plus reserved free space that is
                  never allocated. The sum of quotas may exceed the caps (over-subscription), so watch the disk status above.
                </p>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function AllocationCard({ data }: { data: AdminStorageReport | undefined }) {
  const a = data?.allocation;
  const budgets = a
    ? [
        { label: 'Originals', used: a.originalsUsedBytes, cap: a.originalsCapBytes },
        { label: 'Derived renditions', used: a.derivedUsedBytes, cap: a.derivedCapBytes },
        { label: 'Temporary uploads', used: a.tempUsedBytes, cap: a.tempCapBytes },
      ]
    : [];
  const committed = a ? a.originalsCapBytes + a.derivedCapBytes + a.tempCapBytes + a.reservedFreeBytes : 0;
  const overcommitted = a && a.diskTotalBytes !== null && committed > a.diskTotalBytes;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-4 text-muted-foreground" aria-hidden /> Capacity allocation
        </CardTitle>
        <CardDescription>Usage of each storage budget against its configured cap.</CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/admin/settings?tab=storage">Edit caps</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {!a ? (
          <>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </>
        ) : (
          <>
            {budgets.map((b) => {
              const percent = usagePercent(b.used, b.cap);
              return (
                <div key={b.label} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{b.label}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {formatBytes(b.used)} of {formatQuota(b.cap)}
                      {percent !== null ? ` · ${Math.round(percent)}%` : ''}
                    </span>
                  </div>
                  <Progress value={percent === null ? 0 : Math.min(100, percent)} indicatorClassName={levelIndicatorClass(percent)} aria-label={`${b.label} usage`} />
                </div>
              );
            })}
            <dl className="grid grid-cols-2 gap-3 border-t pt-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Reserved free space</dt>
                <dd className="font-medium tabular-nums">{formatBytes(a.reservedFreeBytes)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Disk capacity</dt>
                <dd className="font-medium tabular-nums">{a.diskTotalBytes !== null ? formatBytes(a.diskTotalBytes) : 'Unknown'}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">Caps + reserve</dt>
                <dd className="font-medium tabular-nums">{formatBytes(committed)}</dd>
              </div>
            </dl>
            {overcommitted ? (
              <Alert variant="warning">
                <AlertTriangle />
                <AlertTitle>Allocation exceeds disk capacity</AlertTitle>
                <AlertDescription>
                  The caps plus reserved space ({formatBytes(committed)}) are larger than the disk ({formatBytes(a.diskTotalBytes ?? 0)}). Lower the caps
                  or add capacity.
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PrefixCard({ data }: { data: AdminStorageReport | undefined }) {
  const prefixes = data ? [...data.prefixes].sort((a, b) => b.bytes - a.bytes) : [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Object storage by prefix</CardTitle>
        <CardDescription>Bytes stored under each top-level prefix of the object store.</CardDescription>
      </CardHeader>
      <CardContent>
        {!data ? (
          <Skeleton className="h-56 w-full" />
        ) : prefixes.length === 0 ? (
          <p className="text-sm text-muted-foreground">The object store is empty.</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ChartContainer className="h-60" aria-label="Bytes stored per prefix">
              <BarChart data={prefixes} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }} barCategoryGap={6}>
                <CartesianGrid {...chartGridProps} vertical horizontal={false} />
                <XAxis type="number" {...chartAxisProps} tickFormatter={(v: number) => formatBytes(v, 0)} />
                <YAxis type="category" dataKey="prefix" {...chartAxisProps} width={88} tick={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }} />
                <Tooltip
                  cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
                  content={<ChartTooltipContent valueFormatter={(v) => formatBytes(v)} />}
                />
                <Bar dataKey="bytes" name="Stored" fill={CHART_COLORS[0]} radius={[0, 4, 4, 0]} maxBarSize={28} />
              </BarChart>
            </ChartContainer>
            <TableCard>
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead>Prefix</TableHead>
                    <TableHead className="text-right">Objects</TableHead>
                    <TableHead className="text-right">Size</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prefixes.map((p) => (
                    <TableRow key={p.prefix}>
                      <TableCell className="font-mono text-xs">{p.prefix}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(p.objects)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatBytes(p.bytes)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
