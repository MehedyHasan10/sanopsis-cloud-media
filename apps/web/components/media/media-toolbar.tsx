'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDownUp, LayoutGrid, List, Search, X } from 'lucide-react';
import { CATEGORY_LABELS, type AssetCategory } from '@cloudmedia/shared';
import type { TagCount } from '@/lib/api-contract-extensions';
import { RANGE_PRESETS } from '@/components/common/date-range';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { FiltersPopover } from './media-filters';
import { ACCESS_LABELS, SORT_OPTIONS, STATUS_LABELS, type LibraryLayout, type MediaParams, type SortId } from './media-params';

/** Search box synced with `?q=` (debounced); external URL changes (clear filters, back button) flow back in. */
function SearchBox({ params }: { params: MediaParams }) {
  const urlQ = params.filters.q;
  const [value, setValue] = useState(urlQ);
  const [lastUrlQ, setLastUrlQ] = useState(urlQ);
  const debounced = useDebouncedValue(value, 300);
  const { setParams } = params;

  // URL changed by something other than this box → adopt it.
  if (urlQ !== lastUrlQ) {
    setLastUrlQ(urlQ);
    if (urlQ !== debounced.trim()) setValue(urlQ);
  }

  useEffect(() => {
    const next = debounced.trim();
    const current = (new URLSearchParams(window.location.search).get('q') ?? '').trim();
    if (next !== current) setParams({ q: next || null });
  }, [debounced, setParams]);

  return (
    <div className="relative min-w-0 flex-1 sm:max-w-sm">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        aria-label="Search assets"
        placeholder="Search name, public ID, tags…"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            setValue('');
          }
        }}
        className="pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Clear search"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          onClick={() => setValue('')}
        >
          <X />
        </Button>
      ) : null}
    </div>
  );
}

export function MediaToolbar({
  params,
  fixedCategory,
  tags,
  tagsLoading,
  tagsError,
  leading,
}: {
  params: MediaParams;
  fixedCategory?: AssetCategory;
  tags: TagCount[] | undefined;
  tagsLoading: boolean;
  tagsError: unknown;
  /** Extra control before the search box (mobile "Folders" button). */
  leading?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {leading}
        <SearchBox params={params} />
      </div>
      <div className="flex items-center gap-2">
        <FiltersPopover params={params} fixedCategory={fixedCategory} tags={tags} tagsLoading={tagsLoading} tagsError={tagsError} />
        <Select value={params.sortId} onValueChange={(v) => params.setParams({ sort: v === 'newest' ? null : (v as SortId) })}>
          <SelectTrigger className="min-w-0 flex-1 sm:w-46 sm:flex-none" aria-label="Sort assets">
            <ArrowDownUp className="size-4 text-muted-foreground" aria-hidden />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {SORT_OPTIONS.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          variant="outline"
          value={params.layout}
          onValueChange={(v) => v && params.setLayout(v as LibraryLayout)}
          aria-label="Layout"
        >
          <ToggleGroupItem value="grid" aria-label="Grid view" title="Grid view">
            <LayoutGrid />
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label="List view" title="List view">
            <List />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}

/** Removable chips for the active filters plus "Clear all". */
export function ActiveFilterChips({ params, fixedCategory }: { params: MediaParams; fixedCategory?: AssetCategory }) {
  const { filters, setParams, view } = params;
  const chips: Array<{ key: string; label: ReactNode; clear: () => void }> = [];
  if (filters.q.trim()) chips.push({ key: 'q', label: <>Search: “{filters.q.trim()}”</>, clear: () => setParams({ q: null }) });
  if (!fixedCategory && filters.category)
    chips.push({ key: 'category', label: `Type: ${CATEGORY_LABELS[filters.category]}`, clear: () => setParams({ category: null, format: null }) });
  if (filters.format)
    chips.push({ key: 'format', label: <>Format: <span className="font-mono uppercase">{filters.format}</span></>, clear: () => setParams({ format: null }) });
  if (filters.access) chips.push({ key: 'access', label: `Access: ${ACCESS_LABELS[filters.access]}`, clear: () => setParams({ access: null }) });
  if (filters.status) chips.push({ key: 'status', label: `Status: ${STATUS_LABELS[filters.status]}`, clear: () => setParams({ status: null }) });
  for (const tag of filters.tags) {
    chips.push({
      key: `tag:${tag}`,
      label: <>Tag: {tag}</>,
      clear: () => {
        const next = filters.tags.filter((t) => t !== tag);
        setParams({ tags: next.length ? next.join(',') : null });
      },
    });
  }
  if (filters.range && view !== 'recent') {
    const range = filters.range;
    const preset = RANGE_PRESETS.find((p) => {
      const r = p.range();
      return r.from === range.from && r.to === range.to;
    });
    chips.push({
      key: 'range',
      label: `Uploaded: ${preset ? preset.label.toLowerCase() : `${range.from} → ${range.to}`}`,
      clear: () => setParams({ from: null, to: null }),
    });
  }
  if (filters.favoriteOnly && view !== 'favorites') chips.push({ key: 'favorite', label: 'Favorites only', clear: () => setParams({ favorite: null }) });

  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
      {chips.map((chip) => (
        <span key={chip.key} className="inline-flex h-7 items-center gap-1 rounded-full border bg-secondary/60 pr-1 pl-2.5 text-xs text-secondary-foreground">
          <span className="max-w-[16rem] truncate">{chip.label}</span>
          <button
            type="button"
            onClick={chip.clear}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={`Remove filter ${typeof chip.label === 'string' ? chip.label : chip.key}`}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <Button variant="link" size="sm" className="h-7 px-1.5 text-xs" onClick={params.clearFilters}>
        Clear all
      </Button>
    </div>
  );
}
