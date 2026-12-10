'use client';

import { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, ImageOff, Search } from 'lucide-react';
import type { AssetDto, Paginated } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes } from '@/lib/utils';

const PAGE_SIZE = 24;

/**
 * Dialog listing the project's READY images (`GET /assets?category=IMAGE&status=READY`) with
 * search and pagination. Used by the Transformation Studio (source + watermark) and AI Tools.
 */
export function ImageAssetPicker({
  open,
  onOpenChange,
  projectId,
  onSelect,
  title = 'Choose an image',
  description = 'Ready images from the current project.',
  selectedIds,
  keepOpen = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onSelect: (asset: AssetDto) => void;
  title?: string;
  description?: string;
  /** Marks assets that are already selected (multi-pick flows). */
  selectedIds?: readonly string[];
  /** Keep the dialog open after a pick so several images can be added. */
  keepOpen?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open so search and page reset on every opening. */}
        {open ? (
          <PickerBody
            projectId={projectId}
            selectedIds={selectedIds}
            onSelect={(asset) => {
              onSelect(asset);
              if (!keepOpen) onOpenChange(false);
            }}
          />
        ) : null}
        {keepOpen ? (
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({
  projectId,
  selectedIds,
  onSelect,
}: {
  projectId: string;
  selectedIds?: readonly string[];
  onSelect: (asset: AssetDto) => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim(), 300);
  const params = { picker: 'image', q, page, pageSize: PAGE_SIZE };

  const query = useQuery({
    queryKey: qk.assets.list(projectId, params),
    queryFn: ({ signal }) =>
      api.get<Paginated<AssetDto>>('/assets', {
        query: { projectId, category: 'IMAGE', status: 'READY', q: q || undefined, page, pageSize: PAGE_SIZE, sort: 'createdAt', order: 'desc' },
        projectId,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const data = query.data;
  const selected = new Set(selectedIds ?? []);

  return (
    <div className="min-w-0 space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search by file name, public id, title or tag"
          aria-label="Search images"
          className="pl-9"
          autoFocus
        />
      </div>

      {query.isPending ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" aria-busy="true" aria-label="Loading images">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="aspect-square w-full rounded-md" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={ImageOff}
          title={q ? 'No images match your search' : 'No images in this project yet'}
          description={
            q ? 'Try a different file name, public id or tag.' : 'Upload images in the Media Library; only images that finished processing are listed.'
          }
          action={
            q ? (
              <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : (
              <Button asChild size="sm">
                <Link href="/media">Open Media Library</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <ul
            className={cn('grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6', query.isPlaceholderData && 'opacity-60 transition-opacity')}
            aria-label="Images"
          >
            {data.items.map((asset) => {
              const isSelected = selected.has(asset.id);
              return (
                <li key={asset.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelect(asset)}
                    aria-pressed={selectedIds ? isSelected : undefined}
                    className={cn(
                      'group block w-full min-w-0 rounded-lg border p-1.5 text-left transition-colors outline-none',
                      'hover:border-primary/60 hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      isSelected && 'border-primary bg-primary/5',
                    )}
                  >
                    <div className="relative">
                      <AssetThumb asset={asset} className="aspect-square w-full rounded-md" />
                      {isSelected ? (
                        <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                          <Check className="size-3.5" aria-hidden />
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 truncate text-xs font-medium" title={asset.filename}>
                      {asset.filename}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
                      {formatBytes(asset.size)}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
          <PaginationBar
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            totalPages={data.totalPages}
            onPageChange={setPage}
            disabled={query.isFetching}
          />
        </>
      )}
    </div>
  );
}
