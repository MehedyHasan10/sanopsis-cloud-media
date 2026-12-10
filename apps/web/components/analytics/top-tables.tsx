'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BarChart3, FolderKanban, ImageIcon } from 'lucide-react';
import { AssetThumb } from '@/components/common/asset-thumb';
import { EnvironmentBadge } from '@/components/common/badges';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { TopAssetRow, TopProjectRow } from '@/lib/api-contract-extensions';
import { cn, formatBytes, formatNumber } from '@/lib/utils';

export type TopAssetMetric = 'requests' | 'bandwidth';

function SectionCard({
  title,
  description,
  action,
  children,
  dimmed,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  children: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <Card className="min-w-0 gap-4">
      <CardHeader>
        <CardTitle>
          <h2 className="text-base font-semibold">{title}</h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent className={cn('transition-opacity', dimmed && 'opacity-60')}>{children}</CardContent>
    </Card>
  );
}

function TableSkeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

function EmptyRows({ icon: Icon, message }: { icon: typeof BarChart3; message: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
      <Icon className="size-5" aria-hidden />
      {message}
    </div>
  );
}

export function TopAssetsCard({
  rows,
  loading,
  error,
  onRetry,
  metric,
  onMetricChange,
  dimmed,
}: {
  rows: TopAssetRow[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  metric: TopAssetMetric;
  onMetricChange: (metric: TopAssetMetric) => void;
  dimmed?: boolean;
}) {
  return (
    <SectionCard
      title="Top assets"
      description={metric === 'requests' ? 'Most requested assets in the period' : 'Assets with the most bandwidth in the period'}
      dimmed={dimmed}
      action={
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={metric}
          onValueChange={(v) => {
            if (v === 'requests' || v === 'bandwidth') onMetricChange(v);
          }}
          aria-label="Rank assets by"
        >
          <ToggleGroupItem value="requests" className="px-2 text-xs">
            Requests
          </ToggleGroupItem>
          <ToggleGroupItem value="bandwidth" className="px-2 text-xs">
            Bandwidth
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {loading ? (
        <TableSkeleton />
      ) : error ? (
        <ErrorState error={error} onRetry={onRetry} compact />
      ) : !rows || rows.length === 0 ? (
        <EmptyRows icon={ImageIcon} message="No assets were delivered in this period." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">#</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead className="text-right">Requests</TableHead>
              <TableHead className="text-right">Bandwidth</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Downloads</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <TableRow key={row.assetId}>
                <TableCell className="text-muted-foreground tabular-nums">{i + 1}</TableCell>
                <TableCell>
                  <Link
                    href={`/media/${row.assetId}`}
                    className="flex min-w-0 items-center gap-3 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <AssetThumb asset={row} className="size-9 shrink-0 rounded" />
                    <span className="min-w-0">
                      <span className="block max-w-56 truncate font-medium">{row.filename}</span>
                      <span className="block max-w-56 truncate font-mono text-xs text-muted-foreground">
                        {row.publicId} · {row.format.toUpperCase()}
                      </span>
                    </span>
                  </Link>
                </TableCell>
                <TableCell className={cn('text-right tabular-nums', metric === 'requests' && 'font-medium')}>{formatNumber(row.requests)}</TableCell>
                <TableCell className={cn('text-right tabular-nums', metric === 'bandwidth' && 'font-medium')}>{formatBytes(row.bandwidthBytes)}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(row.downloads)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}

export function TopProjectsCard({
  rows,
  loading,
  error,
  onRetry,
  onSelectProject,
  dimmed,
}: {
  rows: TopProjectRow[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onSelectProject: (projectId: string) => void;
  dimmed?: boolean;
}) {
  return (
    <SectionCard title="Top projects" description="Busiest projects of the organization in the period" dimmed={dimmed}>
      {loading ? (
        <TableSkeleton />
      ) : error ? (
        <ErrorState error={error} onRetry={onRetry} compact />
      ) : !rows || rows.length === 0 ? (
        <EmptyRows icon={FolderKanban} message="No project activity in this period." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead className="text-right">Requests</TableHead>
              <TableHead className="text-right">Bandwidth</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Uploads</TableHead>
              <TableHead className="hidden text-right md:table-cell">Storage</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.projectId}>
                <TableCell>
                  <div className="flex min-w-0 items-center gap-2">
                    <Button
                      variant="link"
                      className="h-auto max-w-48 justify-start truncate p-0 font-medium"
                      onClick={() => onSelectProject(row.projectId)}
                      title={`Show analytics for ${row.name}`}
                    >
                      {row.name}
                    </Button>
                    <EnvironmentBadge environment={row.environment} short />
                  </div>
                  <span className="block font-mono text-xs text-muted-foreground">{row.cloudName}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(row.requests)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatBytes(row.bandwidthBytes)}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(row.uploads)}</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{formatBytes(row.storageBytes)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}
