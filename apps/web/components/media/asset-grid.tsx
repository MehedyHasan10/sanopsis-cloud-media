'use client';

import type { KeyboardEvent, MouseEvent } from 'react';
import type { AssetDto } from '@cloudmedia/shared';
import { AssetStatusBadge } from '@/components/common/badges';
import { AssetThumb } from '@/components/common/asset-thumb';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { cn, formatBytes, formatDuration, formatRelative } from '@/lib/utils';
import { AssetMenu } from './asset-actions';
import { AccessIcon, FavoriteButton } from './asset-bits';
import { isBusyStatus } from './media-data';

export interface AssetResultsProps {
  items: AssetDto[];
  isSelected: (id: string) => boolean;
  selectionActive: boolean;
  inTrash: boolean;
  /** Plain / modifier click on an item (selection or open on touch). */
  onItemClick: (asset: AssetDto, event: MouseEvent) => void;
  /** Checkbox click (Shift = range). */
  onCheckbox: (asset: AssetDto, shiftKey: boolean) => void;
  onOpen: (asset: AssetDto) => void;
  onFavorite: (asset: AssetDto) => void;
}

const GRID_COLS = 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';

/** Moves focus between cards with the arrow keys (rows are detected from the layout). */
function moveFocus(current: HTMLElement, key: string): boolean {
  const container = current.closest('[data-asset-grid]');
  if (!container) return false;
  const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-asset-card]'));
  const index = cards.indexOf(current);
  if (index < 0) return false;
  const firstTop = cards[0]!.getBoundingClientRect().top;
  const columns = Math.max(1, cards.filter((c) => Math.abs(c.getBoundingClientRect().top - firstTop) < 4).length);
  const target =
    key === 'ArrowRight'
      ? cards[index + 1]
      : key === 'ArrowLeft'
        ? cards[index - 1]
        : key === 'ArrowDown'
          ? cards[Math.min(cards.length - 1, index + columns)]
          : key === 'ArrowUp'
            ? cards[index - columns]
            : key === 'Home'
              ? cards[0]
              : key === 'End'
                ? cards[cards.length - 1]
                : undefined;
  if (!target || target === current) return false;
  target.focus();
  target.scrollIntoView({ block: 'nearest' });
  return true;
}

export function AssetGrid({ items, isSelected, selectionActive, inTrash, onItemClick, onCheckbox, onOpen, onFavorite }: AssetResultsProps) {
  return (
    <ul className={GRID_COLS} data-asset-grid aria-label="Assets">
      {items.map((asset) => {
        const selected = isSelected(asset.id);
        const busy = isBusyStatus(asset);
        const showDuration = (asset.category === 'VIDEO' || asset.category === 'AUDIO') && asset.duration !== null;
        const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            onOpen(asset);
          } else if (e.key === ' ') {
            e.preventDefault();
            onCheckbox(asset, e.shiftKey);
          } else if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            if (moveFocus(e.currentTarget, e.key)) e.preventDefault();
          }
        };
        return (
          <li key={asset.id} className="min-w-0">
            <div
              data-asset-card
              role="group"
              data-selected={selected || undefined}
              tabIndex={0}
              aria-label={`${asset.filename}${selected ? ', selected' : ''}`}
              onClick={(e) => onItemClick(asset, e)}
              onDoubleClick={() => onOpen(asset)}
              onKeyDown={onKeyDown}
              className={cn(
                'group relative flex h-full cursor-default flex-col overflow-hidden rounded-lg border bg-card shadow-xs transition-[box-shadow,border-color] outline-none select-none',
                'hover:border-foreground/20 hover:shadow-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
                selected && 'border-primary bg-primary/5 ring-1 ring-primary',
              )}
            >
              <div className="relative">
                <AssetThumb asset={asset} className={cn('aspect-square w-full', inTrash && 'opacity-70 grayscale-[40%]')} />

                <div
                  className={cn(
                    'absolute top-2 left-2 flex rounded-[5px] bg-background/90 p-0.5 shadow-sm transition-opacity',
                    selectionActive || selected
                      ? 'opacity-100'
                      : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100',
                  )}
                >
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
                </div>

                {!inTrash ? (
                  <FavoriteButton
                    asset={asset}
                    onToggle={onFavorite}
                    className={cn(
                      'absolute top-1.5 right-1.5 bg-background/90 shadow-sm backdrop-blur-sm hover:bg-background',
                      asset.favorite ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100',
                    )}
                  />
                ) : null}

                {asset.status !== 'READY' ? (
                  <div className="absolute bottom-2 left-2 flex items-center">
                    <AssetStatusBadge status={asset.status} className="gap-1 shadow-sm" />
                    {busy ? (
                      <span className="ml-1 flex rounded-full bg-background/90 p-0.5 shadow-sm">
                        <Spinner className="size-3 text-info" aria-label="Processing" />
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {showDuration ? (
                  <span className="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums">
                    {formatDuration(asset.duration)}
                  </span>
                ) : null}
              </div>

              <div className="flex min-w-0 items-start gap-1 p-2.5 pr-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm leading-5 font-medium" title={asset.filename}>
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
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    {inTrash ? (
                      <span className="truncate">Deleted {formatRelative(asset.deletedAt)}</span>
                    ) : (
                      <>
                        <span className="font-mono uppercase">{asset.format}</span>
                        <span aria-hidden>·</span>
                        <span className="truncate tabular-nums">{formatBytes(asset.size)}</span>
                        <AccessIcon access={asset.access} className="ml-auto" />
                      </>
                    )}
                  </div>
                </div>
                <AssetMenu asset={asset} inTrash={inTrash} triggerClassName="-mt-0.5 shrink-0" />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function AssetGridSkeleton({ count }: { count: number }) {
  return (
    <div className={GRID_COLS} aria-busy="true" aria-label="Loading assets">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-lg border bg-card">
          <Skeleton className="aspect-square w-full rounded-none" />
          <div className="space-y-2 p-2.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}
