'use client';

import type { KeyboardEvent } from 'react';
import { CATEGORY_LABELS } from '@cloudmedia/shared';
import { AssetStatusBadge } from '@/components/common/badges';
import { AssetThumb } from '@/components/common/asset-thumb';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn, formatBytes, formatDateTime, formatRelative } from '@/lib/utils';
import { AssetMenu } from './asset-actions';
import { AccessIcon, assetDimensions, FavoriteButton, uploaderName } from './asset-bits';
import type { AssetResultsProps } from './asset-grid';
import { isBusyStatus } from './media-data';

function moveRowFocus(current: HTMLElement, key: string): boolean {
  const target =
    key === 'ArrowDown'
      ? current.nextElementSibling
      : key === 'ArrowUp'
        ? current.previousElementSibling
        : key === 'Home'
          ? current.parentElement?.firstElementChild
          : key === 'End'
            ? current.parentElement?.lastElementChild
            : null;
  if (!(target instanceof HTMLElement) || target === current) return false;
  target.focus();
  return true;
}

export function AssetTable({
  items,
  isSelected,
  selectionActive,
  inTrash,
  onItemClick,
  onCheckbox,
  onOpen,
  onFavorite,
  allSelected,
  someSelected,
  onToggleAll,
}: AssetResultsProps & { allSelected: boolean; someSelected: boolean; onToggleAll: () => void }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <Table className="min-w-[960px]">
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10 pl-3">
              <Checkbox
                aria-label={allSelected ? 'Deselect all on this page' : 'Select all on this page'}
                checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                onCheckedChange={onToggleAll}
              />
            </TableHead>
            <TableHead className="w-14">
              <span className="sr-only">Preview</span>
            </TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Dimensions</TableHead>
            <TableHead className="text-right">Size</TableHead>
            <TableHead>Access</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>{inTrash ? 'Deleted' : 'Updated'}</TableHead>
            <TableHead>Uploaded by</TableHead>
            <TableHead className="w-20">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((asset) => {
            const selected = isSelected(asset.id);
            const when = inTrash ? asset.deletedAt : asset.updatedAt;
            const onKeyDown = (e: KeyboardEvent<HTMLTableRowElement>) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                onOpen(asset);
              } else if (e.key === ' ') {
                e.preventDefault();
                onCheckbox(asset, e.shiftKey);
              } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                if (moveRowFocus(e.currentTarget, e.key)) e.preventDefault();
              }
            };
            return (
              <TableRow
                key={asset.id}
                tabIndex={0}
                aria-selected={selected}
                data-state={selected ? 'selected' : undefined}
                onClick={(e) => onItemClick(asset, e)}
                onDoubleClick={() => onOpen(asset)}
                onKeyDown={onKeyDown}
                className="cursor-default outline-none select-none focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset data-[state=selected]:bg-primary/5"
              >
                <TableCell className="pl-3">
                  <Checkbox
                    tabIndex={-1}
                    checked={selected}
                    aria-label={`Select ${asset.filename}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onCheckbox(asset, e.shiftKey);
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  />
                </TableCell>
                <TableCell className="py-1.5">
                  <AssetThumb asset={asset} className={cn('size-10 rounded-md', inTrash && 'opacity-70')} />
                </TableCell>
                <TableCell className="max-w-[22rem]">
                  <div className="min-w-0">
                    <p className="truncate font-medium" title={asset.filename}>
                      <span
                        className="cursor-pointer hover:underline"
                        onClick={(e) => {
                          if (e.shiftKey || e.metaKey || e.ctrlKey || selectionActive) return;
                          e.stopPropagation();
                          onOpen(asset);
                        }}
                      >
                        {asset.filename}
                      </span>
                    </p>
                    <p className="truncate font-mono text-xs text-muted-foreground" title={asset.publicId}>
                      {asset.publicId}
                    </p>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <span className="text-muted-foreground">{CATEGORY_LABELS[asset.category] ?? asset.category}</span>
                  <span className="ml-1.5 font-mono text-xs uppercase">{asset.format}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">{assetDimensions(asset)}</TableCell>
                <TableCell className="text-right whitespace-nowrap tabular-nums">{formatBytes(asset.size)}</TableCell>
                <TableCell>
                  <AccessIcon access={asset.access} withLabel />
                </TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-1.5">
                    <AssetStatusBadge status={asset.status} />
                    {isBusyStatus(asset) ? <Spinner className="size-3.5 text-info" aria-label="Processing" /> : null}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span>{formatRelative(when)}</span>
                    </TooltipTrigger>
                    <TooltipContent>{formatDateTime(when)}</TooltipContent>
                  </Tooltip>
                </TableCell>
                <TableCell className="max-w-[12rem] truncate text-muted-foreground" title={asset.uploadedBy?.email}>
                  {uploaderName(asset)}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-0.5">
                    {!inTrash ? <FavoriteButton asset={asset} onToggle={onFavorite} /> : null}
                    <AssetMenu asset={asset} inTrash={inTrash} />
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export function AssetTableSkeleton({ rows }: { rows: number }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card" aria-busy="true" aria-label="Loading assets">
      <div className="border-b bg-muted/40 px-3 py-3">
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="divide-y">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-3 py-2">
            <Skeleton className="size-4" />
            <Skeleton className="size-10 rounded-md" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/4" />
            </div>
            <Skeleton className="hidden h-4 w-20 sm:block" />
            <Skeleton className="hidden h-4 w-16 md:block" />
            <Skeleton className="hidden h-4 w-24 lg:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
