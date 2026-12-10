'use client';

import { useMemo } from 'react';
import { Check, ListFilter, X } from 'lucide-react';
import { CATEGORY_LABELS, FORMATS, type AssetCategory } from '@cloudmedia/shared';
import type { TagCount } from '@/lib/api-contract-extensions';
import { DateRangeFilter, lastDays } from '@/components/common/date-range';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { cn, formatNumber } from '@/lib/utils';
import { errorMessage } from '@/lib/errors';
import { ACCESS_LABELS, ACCESS_OPTIONS, CATEGORY_OPTIONS, STATUS_LABELS, STATUS_OPTIONS, type MediaParams } from './media-params';

const ANY = '__any__';

/** Formats offered in the format filter for a category (all formats when no category is set). */
export function formatsFor(category: AssetCategory | null) {
  return FORMATS.filter((f) => !category || f.category === category);
}

export function FiltersPopover({
  params,
  fixedCategory,
  tags,
  tagsLoading,
  tagsError,
}: {
  params: MediaParams;
  fixedCategory?: AssetCategory;
  tags: TagCount[] | undefined;
  tagsLoading: boolean;
  tagsError: unknown;
}) {
  const { filters, setParams, view, filterCount, effectiveCategory } = params;
  const formats = useMemo(() => formatsFor(effectiveCategory), [effectiveCategory]);
  const selectedTags = new Set(filters.tags);

  const toggleTag = (tag: string) => {
    const next = selectedTags.has(tag) ? filters.tags.filter((t) => t !== tag) : [...filters.tags, tag];
    setParams({ tags: next.length ? next.join(',') : null });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="gap-2" aria-label={filterCount ? `Filters (${filterCount} active)` : 'Filters'}>
          <ListFilter />
          <span className="hidden sm:inline">Filters</span>
          {filterCount > 0 ? (
            <Badge variant="default" className="h-5 min-w-5 rounded-full px-1.5 tabular-nums">
              {filterCount}
            </Badge>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-88 p-0">
        <div className="flex items-center justify-between px-4 pt-3 pb-2">
          <p className="text-sm font-semibold">Filters</p>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={filterCount === 0} onClick={params.clearFilters}>
            Reset
          </Button>
        </div>
        <Separator />
        <div className="grid max-h-[min(70vh,36rem)] gap-4 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-3">
            {!fixedCategory ? (
              <div className="grid gap-1.5">
                <Label htmlFor="filter-category" className="text-xs">
                  Type
                </Label>
                <Select
                  value={filters.category ?? ANY}
                  onValueChange={(v) => {
                    const category = v === ANY ? null : (v as AssetCategory);
                    const keepFormat = filters.format && (!category || FORMATS.some((f) => f.format === filters.format && f.category === category));
                    setParams({ category, format: keepFormat ? filters.format : null });
                  }}
                >
                  <SelectTrigger id="filter-category" size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>Any type</SelectItem>
                    {CATEGORY_OPTIONS.map((c) => (
                      <SelectItem key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <Label htmlFor="filter-format" className="text-xs">
                Format
              </Label>
              <Select value={filters.format ?? ANY} onValueChange={(v) => setParams({ format: v === ANY ? null : v })}>
                <SelectTrigger id="filter-format" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={ANY}>Any format</SelectItem>
                  {formats.map((f) => (
                    <SelectItem key={f.format} value={f.format}>
                      <span className="font-mono text-xs uppercase">{f.format}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="filter-access" className="text-xs">
                Access
              </Label>
              <Select value={filters.access ?? ANY} onValueChange={(v) => setParams({ access: v === ANY ? null : v })}>
                <SelectTrigger id="filter-access" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any access</SelectItem>
                  {ACCESS_OPTIONS.map((a) => (
                    <SelectItem key={a} value={a}>
                      {ACCESS_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="filter-status" className="text-xs">
                Status
              </Label>
              <Select value={filters.status ?? ANY} onValueChange={(v) => setParams({ status: v === ANY ? null : v })}>
                <SelectTrigger id="filter-status" size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any status</SelectItem>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {view !== 'recent' ? (
            <div className="grid gap-1.5">
              <span className="text-xs font-medium">Uploaded</span>
              {filters.range ? (
                <div className="flex items-center gap-2">
                  <DateRangeFilter
                    className="flex-1"
                    value={filters.range}
                    onChange={(range) => setParams({ from: range.from, to: range.to })}
                  />
                  <Button variant="ghost" size="icon-sm" aria-label="Clear date range" onClick={() => setParams({ from: null, to: null })}>
                    <X />
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {[7, 30, 90].map((days) => (
                    <Button
                      key={days}
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => {
                        const range = lastDays(days);
                        setParams({ from: range.from, to: range.to });
                      }}
                    >
                      Last {days} days
                    </Button>
                  ))}
                  <span className="self-center text-xs text-muted-foreground">Any time</span>
                </div>
              )}
            </div>
          ) : null}

          <div className="grid gap-1.5">
            <span className="text-xs font-medium">
              Tags {filters.tags.length ? <span className="text-muted-foreground">· all of {filters.tags.length} selected</span> : null}
            </span>
            {tagsError ? (
              <p className="text-xs text-destructive">Could not load tags: {errorMessage(tagsError)}</p>
            ) : (
              <Command className="rounded-md border">
                <CommandInput placeholder="Search tags…" aria-label="Search tags" />
                <CommandList className="max-h-44">
                  {tagsLoading ? (
                    <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                      <Spinner className="size-3.5" /> Loading tags…
                    </div>
                  ) : (
                    <CommandEmpty className="py-4 text-xs">{tags && tags.length === 0 ? 'No tags in this project yet' : 'No matching tags'}</CommandEmpty>
                  )}
                  {/* Selected tags missing from the project list (e.g. typed into the URL) stay removable. */}
                  <CommandGroup>
                    {[...filters.tags.filter((t) => !tags?.some((x) => x.tag === t)).map((t) => ({ tag: t, count: null as number | null })), ...(tags ?? [])].map((t) => {
                      const active = selectedTags.has(t.tag);
                      return (
                        <CommandItem key={t.tag} value={t.tag} onSelect={() => toggleTag(t.tag)}>
                          <span
                            className={cn(
                              'flex size-4 items-center justify-center rounded-[4px] border',
                              active ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                            )}
                            aria-hidden
                          >
                            {active ? <Check className="size-3 text-primary-foreground" /> : null}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {t.tag}
                            {active ? <span className="sr-only"> (selected)</span> : null}
                          </span>
                          {t.count !== null ? <span className="text-xs text-muted-foreground tabular-nums">{formatNumber(t.count)}</span> : null}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </CommandList>
              </Command>
            )}
          </div>

          {view !== 'favorites' ? (
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="filter-favorites" className="text-sm font-normal">
                Favorites only
              </Label>
              <Switch
                id="filter-favorites"
                checked={filters.favoriteOnly}
                onCheckedChange={(checked) => setParams({ favorite: checked ? '1' : null })}
              />
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
