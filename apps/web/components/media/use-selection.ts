'use client';

import { useCallback, useMemo, useState } from 'react';

/**
 * Selection of items on the current page. Selection is cleared whenever `scopeKey` changes
 * (filters, folder, page, view) and is always intersected with the ids currently listed, so
 * assets that disappear after a refetch are never acted upon.
 */
export function useSelection(itemIds: readonly string[], scopeKey: string) {
  const [scope, setScope] = useState(scopeKey);
  const [raw, setRaw] = useState<ReadonlySet<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);

  if (scope !== scopeKey) {
    setScope(scopeKey);
    setRaw(new Set());
    setAnchor(null);
  }

  const ids = useMemo(() => {
    const visible = new Set<string>();
    for (const id of itemIds) if (raw.has(id)) visible.add(id);
    return visible as ReadonlySet<string>;
  }, [itemIds, raw]);

  const toggle = useCallback((id: string) => {
    setRaw((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setAnchor(id);
  }, []);

  /** Shift+click: selects every item between the anchor (last clicked) and `id`. */
  const selectRange = useCallback(
    (id: string) => {
      const to = itemIds.indexOf(id);
      const from = anchor ? itemIds.indexOf(anchor) : -1;
      if (to < 0) return;
      if (from < 0) {
        setRaw((prev) => new Set(prev).add(id));
        setAnchor(id);
        return;
      }
      const [start, end] = from <= to ? [from, to] : [to, from];
      setRaw((prev) => {
        const next = new Set(prev);
        for (let i = start; i <= end; i++) next.add(itemIds[i]!);
        return next;
      });
      setAnchor(id);
    },
    [anchor, itemIds],
  );

  const setMany = useCallback((targetIds: readonly string[], selected: boolean) => {
    setRaw((prev) => {
      const next = new Set(prev);
      for (const id of targetIds) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback(() => setMany(itemIds, true), [itemIds, setMany]);

  const clear = useCallback(() => {
    setRaw(new Set());
    setAnchor(null);
  }, []);

  const count = ids.size;
  const allSelected = itemIds.length > 0 && count === itemIds.length;

  return {
    ids,
    count,
    allSelected,
    someSelected: count > 0 && !allSelected,
    isSelected: (id: string) => ids.has(id),
    toggle,
    selectRange,
    setMany,
    selectAll,
    clear,
  };
}

export type Selection = ReturnType<typeof useSelection>;
