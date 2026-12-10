'use client';

import { useCallback, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { startOfDay, subDays } from 'date-fns';
import {
  CATEGORY_LABELS,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  type AssetAccess,
  type AssetCategory,
  type AssetStatus,
} from '@cloudmedia/shared';
import { rangeToIso, type DateRange } from '@/components/common/date-range';
import { storageGet, storageSet } from '@/lib/utils';

/** Media library state that lives in the URL (filters, view, folder, sort, page, open asset). */

export const MEDIA_VIEWS = ['all', 'favorites', 'recent', 'trash', 'duplicates'] as const;
export type MediaView = (typeof MEDIA_VIEWS)[number];

export const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest first', sort: 'createdAt', order: 'desc' },
  { id: 'oldest', label: 'Oldest first', sort: 'createdAt', order: 'asc' },
  { id: 'name-asc', label: 'Name A–Z', sort: 'filename', order: 'asc' },
  { id: 'name-desc', label: 'Name Z–A', sort: 'filename', order: 'desc' },
  { id: 'largest', label: 'Largest first', sort: 'size', order: 'desc' },
  { id: 'smallest', label: 'Smallest first', sort: 'size', order: 'asc' },
  { id: 'updated', label: 'Recently updated', sort: 'updatedAt', order: 'desc' },
] as const;
export type SortId = (typeof SORT_OPTIONS)[number]['id'];
const DEFAULT_SORT: SortId = 'newest';

export const ACCESS_OPTIONS: readonly AssetAccess[] = ['PUBLIC', 'SIGNED', 'PRIVATE'];
export const ACCESS_LABELS: Record<AssetAccess, string> = { PUBLIC: 'Public', SIGNED: 'Signed', PRIVATE: 'Private' };
export const STATUS_OPTIONS: readonly AssetStatus[] = ['UPLOADING', 'SCANNING', 'READY', 'QUARANTINED', 'FAILED'];
export const STATUS_LABELS: Record<AssetStatus, string> = {
  UPLOADING: 'Uploading',
  SCANNING: 'Scanning',
  READY: 'Ready',
  QUARANTINED: 'Quarantined',
  FAILED: 'Failed',
};
export const CATEGORY_OPTIONS = Object.keys(CATEGORY_LABELS) as AssetCategory[];

export type LibraryLayout = 'grid' | 'list';
const LAYOUT_KEY = 'cloudmedia.media.layout';
const PAGE_SIZE_KEY = 'cloudmedia.media.pageSize';

export interface MediaFilters {
  q: string;
  /** Category chosen in the filter (only on the all-media page). */
  category: AssetCategory | null;
  format: string | null;
  access: AssetAccess | null;
  status: AssetStatus | null;
  tags: string[];
  range: DateRange | null;
  favoriteOnly: boolean;
}

export type ParamPatch = Record<string, string | null | undefined>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function oneOf<T extends string>(value: string | null, options: readonly T[]): T | null {
  return value !== null && (options as readonly string[]).includes(value) ? (value as T) : null;
}

function readPageSize(): number {
  const stored = Number(storageGet(PAGE_SIZE_KEY));
  return (PAGE_SIZES as readonly number[]).includes(stored) ? stored : DEFAULT_PAGE_SIZE;
}

function readLayout(): LibraryLayout {
  return storageGet(LAYOUT_KEY) === 'list' ? 'list' : 'grid';
}

export function useMediaParams(fixedCategory?: AssetCategory) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [pageSize, setPageSizeState] = useState<number>(readPageSize);
  const [layout, setLayoutState] = useState<LibraryLayout>(readLayout);
  // "Recent" = uploaded since local midnight six days ago (stable for the lifetime of the view).
  const [recentFrom] = useState(() => subDays(startOfDay(new Date()), 6).toISOString());

  const view: MediaView = oneOf(searchParams.get('view'), MEDIA_VIEWS) ?? 'all';
  const folderId = view === 'all' ? searchParams.get('folder') || null : null;
  const recursiveParam = searchParams.get('recursive');
  // At Home the whole library is shown by default; inside a folder only its direct contents.
  const recursive = recursiveParam === '1' ? true : recursiveParam === '0' ? false : folderId === null;
  const sortId: SortId = oneOf(searchParams.get('sort'), SORT_OPTIONS.map((s) => s.id)) ?? DEFAULT_SORT;
  const pageRaw = Number(searchParams.get('page'));
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const assetId = searchParams.get('asset') || null;

  const q = searchParams.get('q') ?? '';
  const categoryParam = fixedCategory ? null : oneOf(searchParams.get('category'), CATEGORY_OPTIONS);
  const format = searchParams.get('format') || null;
  const access = oneOf(searchParams.get('access'), ACCESS_OPTIONS);
  const status = oneOf(searchParams.get('status'), STATUS_OPTIONS);
  const tagsRaw = searchParams.get('tags') ?? '';
  const fromRaw = searchParams.get('from');
  const toRaw = searchParams.get('to');
  const favoriteOnly = searchParams.get('favorite') === '1';

  const filters: MediaFilters = useMemo(() => {
    const from = fromRaw && DATE_RE.test(fromRaw) ? fromRaw : null;
    const to = toRaw && DATE_RE.test(toRaw) ? toRaw : null;
    return {
      q,
      category: categoryParam,
      format,
      access,
      status,
      tags: tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      range: from || to ? { from: from ?? to ?? '', to: to ?? from ?? '' } : null,
      favoriteOnly,
    };
  }, [q, categoryParam, format, access, status, tagsRaw, fromRaw, toRaw, favoriteOnly]);

  /** Applies a patch to the current URL (read fresh from `location`, so rapid updates compose). */
  const setParams = useCallback(
    (patch: ParamPatch, options: { resetPage?: boolean; push?: boolean } = {}) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined || value === '') next.delete(key);
        else next.set(key, value);
      }
      if (options.resetPage ?? true) next.delete('page');
      const qs = next.toString();
      const href = qs ? `${pathname}?${qs}` : pathname;
      if (options.push) router.push(href, { scroll: false });
      else router.replace(href, { scroll: false });
    },
    [pathname, router],
  );

  const setPageSize = useCallback(
    (size: number) => {
      setPageSizeState(size);
      storageSet(PAGE_SIZE_KEY, String(size));
      setParams({}, { resetPage: true });
    },
    [setParams],
  );

  const setLayout = useCallback((next: LibraryLayout) => {
    setLayoutState(next);
    storageSet(LAYOUT_KEY, next);
  }, []);

  const clearFilters = useCallback(() => {
    setParams({ q: null, category: null, format: null, access: null, status: null, tags: null, from: null, to: null, favorite: null });
  }, [setParams]);

  const effectiveCategory = fixedCategory ?? filters.category ?? null;

  /** Number of active filters shown on the Filters button (search is counted separately). */
  const filterCount =
    (filters.category ? 1 : 0) +
    (filters.format ? 1 : 0) +
    (filters.access ? 1 : 0) +
    (filters.status ? 1 : 0) +
    filters.tags.length +
    (filters.range && view !== 'recent' ? 1 : 0) +
    (filters.favoriteOnly && view !== 'favorites' ? 1 : 0);
  const hasFilters = filterCount > 0 || filters.q.trim() !== '';

  /** Query for GET /assets plus whether to list only the root level (`folder=` with an empty path). */
  const listQuery = useMemo(() => {
    const sort = SORT_OPTIONS.find((s) => s.id === sortId) ?? SORT_OPTIONS[0];
    const iso = filters.range ? rangeToIso(filters.range) : null;
    const from = view === 'recent' ? recentFrom : iso?.from;
    const to = view === 'recent' ? undefined : iso?.to;
    const rootOnly = view === 'all' && folderId === null && !recursive;
    const query: Record<string, string | number | boolean | undefined> = {
      q: filters.q.trim() || undefined,
      category: effectiveCategory ?? undefined,
      folderId: view === 'all' ? folderId ?? undefined : undefined,
      recursive: view === 'all' && folderId !== null && recursive ? true : undefined,
      tags: filters.tags.length ? filters.tags.join(',') : undefined,
      access: filters.access ?? undefined,
      status: filters.status ?? undefined,
      favorite: view === 'favorites' || filters.favoriteOnly ? true : undefined,
      trash: view === 'trash' ? true : undefined,
      format: filters.format ?? undefined,
      from,
      to,
      sort: sort.sort,
      order: sort.order,
      page,
      pageSize,
    };
    return { query, rootOnly };
  }, [effectiveCategory, filters, folderId, page, pageSize, recentFrom, recursive, sortId, view]);

  return {
    view,
    folderId,
    recursive,
    sortId,
    page,
    pageSize,
    assetId,
    filters,
    effectiveCategory,
    filterCount,
    hasFilters,
    layout,
    listQuery,
    setParams,
    setPageSize,
    setLayout,
    clearFilters,
  };
}

export type MediaParams = ReturnType<typeof useMediaParams>;
