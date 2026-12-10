'use client';

import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { DateRange } from '@/components/common/date-range';

export type UrlUpdates = Record<string, string | number | null | undefined>;

/**
 * Filter state kept in the URL query string (shareable, survives reloads). `set` merges updates
 * into the current query; null / undefined / '' remove a key. Uses `router.replace` so filter
 * changes do not pile up history entries.
 */
export function useUrlState() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const set = useCallback(
    (updates: UrlUpdates) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === undefined || value === '') next.delete(key);
        else next.set(key, String(value));
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [searchParams, router, pathname],
  );

  return { params: searchParams, set };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Reads `from` / `to` (yyyy-MM-dd) from the URL, falling back to `fallback` when absent or invalid. */
export function readRange(params: URLSearchParams | { get(key: string): string | null }, fallback: DateRange): DateRange {
  const from = params.get('from');
  const to = params.get('to');
  if (from && to && DAY_RE.test(from) && DAY_RE.test(to) && from <= to) return { from, to };
  return fallback;
}

/** Reads a positive integer query parameter. */
export function readPositiveInt(value: string | null, fallback: number): number {
  const n = value === null ? NaN : Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
