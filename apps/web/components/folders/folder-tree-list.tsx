'use client';

import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Folder, FolderOpen, Home } from 'lucide-react';
import type { FolderDto } from '@cloudmedia/shared';
import { cn, formatCompact } from '@/lib/utils';
import { folderAncestors, type FolderIndex } from './use-folders';

const ROOT_KEY = '__root__';

export interface FolderRowMenu {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Moves keyboard focus back to the row (e.g. when its menu closes). */
  focusRow(): void;
}

interface Row {
  key: string;
  folder: FolderDto | null;
  level: number;
  hasChildren: boolean;
  expanded: boolean;
  parentKey: string | null;
  posinset: number;
  setsize: number;
}

/**
 * Presentational, keyboard-navigable folder tree (WAI-ARIA tree pattern, flat rendering with
 * aria-level). Used by FolderTree and FolderPickerDialog.
 */
export function FolderTreeList({
  index,
  selectedId,
  onSelect,
  rootLabel = 'All assets',
  excludeIds,
  currentId,
  revealId,
  version,
  renderActions,
  ariaLabel = 'Folders',
  className,
}: {
  index: FolderIndex;
  selectedId: string | null;
  onSelect: (folder: FolderDto | null) => void;
  rootLabel?: string;
  /** Folders hidden from the tree (with their subtrees). */
  excludeIds?: ReadonlySet<string>;
  /** Marks the current location (pickers). `undefined` = no marker, null = root. */
  currentId?: string | null;
  /** Expands the ancestors of this folder as well (e.g. a newly created folder). */
  revealId?: string | null;
  /** Changes when the folder data changes (re-applies auto-expansion). */
  version?: number;
  renderActions?: (folder: FolderDto | null, menu: FolderRowMenu) => ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  const ancestorIds = (id: string | null | undefined) => (id ? folderAncestors(index, id).map((f) => f.id) : []);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([...ancestorIds(selectedId), ...ancestorIds(revealId)]));
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const treeId = useId();
  const rowDomId = (key: string) => `${treeId}-row-${key}`;

  // Auto-expand the ancestors of the selected / revealed folder whenever they or the data change.
  const autoKey = `${selectedId ?? ''}|${revealId ?? ''}|${version ?? 0}|${index.byId.size}`;
  const [appliedAutoKey, setAppliedAutoKey] = useState(autoKey);
  if (appliedAutoKey !== autoKey) {
    setAppliedAutoKey(autoKey);
    const wanted = [...ancestorIds(selectedId), ...ancestorIds(revealId)];
    if (wanted.some((id) => !expanded.has(id))) setExpanded(new Set([...expanded, ...wanted]));
  }

  const rows = useMemo(() => {
    const visibleChildren = (parentId: string | null) => (index.children.get(parentId) ?? []).filter((f) => !excludeIds?.has(f.id));
    const top = visibleChildren(null);
    const list: Row[] = [{ key: ROOT_KEY, folder: null, level: 1, hasChildren: top.length > 0, expanded: true, parentKey: null, posinset: 1, setsize: 1 }];
    const walk = (parentId: string | null, parentKey: string, level: number, seen: Set<string>) => {
      const kids = visibleChildren(parentId);
      kids.forEach((folder, i) => {
        if (seen.has(folder.id)) return;
        seen.add(folder.id);
        const grandchildren = visibleChildren(folder.id);
        const isExpanded = expanded.has(folder.id) && grandchildren.length > 0;
        list.push({ key: folder.id, folder, level, hasChildren: grandchildren.length > 0, expanded: isExpanded, parentKey, posinset: i + 1, setsize: kids.length });
        if (isExpanded) walk(folder.id, folder.id, level + 1, seen);
      });
    };
    walk(null, ROOT_KEY, 2, new Set());
    return list;
  }, [index, excludeIds, expanded]);

  const selectedKey = selectedId === null ? ROOT_KEY : selectedId;
  const tabbableKey = [focusKey, selectedKey].find((k) => k !== null && rows.some((r) => r.key === k)) ?? ROOT_KEY;

  const toggle = (key: string, open?: boolean) => {
    if (key === ROOT_KEY) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      const shouldOpen = open ?? !prev.has(key);
      if (shouldOpen) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const focusRow = (key: string) => {
    setFocusKey(key);
    document.getElementById(rowDomId(key))?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute('role') !== 'treeitem') return;
    const key = target.dataset.key;
    const i = rows.findIndex((r) => r.key === key);
    const row = rows[i];
    if (!row) return;
    const moveTo = (index: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, index))];
      if (next) focusRow(next.key);
    };
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      if (!renderActions) return;
      setMenuFor(row.key);
      event.preventDefault();
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        moveTo(i + 1);
        break;
      case 'ArrowUp':
        moveTo(i - 1);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(rows.length - 1);
        break;
      case 'ArrowRight':
        if (row.hasChildren && !row.expanded) toggle(row.key, true);
        else if (row.hasChildren) moveTo(i + 1);
        break;
      case 'ArrowLeft':
        if (row.folder && row.expanded) toggle(row.key, false);
        else if (row.parentKey) focusRow(row.parentKey);
        break;
      case 'Enter':
      case ' ':
        onSelect(row.folder);
        break;
      default: {
        // Type-ahead: jump to the next folder starting with the typed character.
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || !/\S/.test(event.key)) return;
        const char = event.key.toLowerCase();
        for (let step = 1; step <= rows.length; step += 1) {
          const candidate = rows[(i + step) % rows.length]!;
          const label = candidate.folder ? candidate.folder.name : rootLabel;
          if (label.toLowerCase().startsWith(char)) {
            focusRow(candidate.key);
            break;
          }
        }
      }
    }
    event.preventDefault();
  };

  return (
    <div role="tree" aria-label={ariaLabel} onKeyDown={onKeyDown} className={cn('flex flex-col gap-px', className)}>
      {rows.map((row) => {
        const selected = row.key === selectedKey;
        const isCurrent = currentId !== undefined && (row.folder?.id ?? null) === (currentId ?? null);
        const Icon = row.folder ? (row.expanded || selected ? FolderOpen : Folder) : Home;
        const label = row.folder ? row.folder.name : rootLabel;
        return (
          <div
            key={row.key}
            id={rowDomId(row.key)}
            role="treeitem"
            data-key={row.key}
            aria-level={row.level}
            aria-setsize={row.setsize}
            aria-posinset={row.posinset}
            aria-expanded={row.hasChildren ? row.expanded : undefined}
            aria-selected={selected}
            aria-label={row.folder ? `${label}, ${row.folder.assetCount} ${row.folder.assetCount === 1 ? 'asset' : 'assets'}` : label}
            tabIndex={row.key === tabbableKey ? 0 : -1}
            title={row.folder?.path}
            onFocus={(e) => {
              if (e.target === e.currentTarget) setFocusKey(row.key);
            }}
            onClick={() => {
              setFocusKey(row.key);
              onSelect(row.folder);
              if (row.hasChildren && !row.expanded) toggle(row.key, true);
            }}
            onContextMenu={
              renderActions
                ? (e) => {
                    e.preventDefault();
                    setFocusKey(row.key);
                    setMenuFor(row.key);
                  }
                : undefined
            }
            className={cn(
              'group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 text-sm outline-none select-none transition-colors',
              'hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
              selected && 'bg-accent font-medium text-accent-foreground hover:bg-accent',
            )}
            style={{ paddingLeft: `${0.25 + (row.level - 1) * 0.875}rem` }}
          >
            <span
              aria-hidden
              onClick={(e) => {
                if (!row.hasChildren || !row.folder) return;
                e.stopPropagation();
                toggle(row.key);
              }}
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background/70',
                (!row.hasChildren || !row.folder) && 'invisible',
              )}
            >
              <ChevronRight className={cn('size-3.5 transition-transform', row.expanded && 'rotate-90')} />
            </span>
            <Icon className={cn('size-4 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {isCurrent ? <span className="shrink-0 rounded border px-1 text-[10px] font-medium text-muted-foreground uppercase">Current</span> : null}
            {row.folder && row.folder.assetCount > 0 ? (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-hidden>
                {formatCompact(row.folder.assetCount)}
              </span>
            ) : null}
            {renderActions
              ? renderActions(row.folder, {
                  open: menuFor === row.key,
                  onOpenChange: (open) => setMenuFor(open ? row.key : null),
                  focusRow: () => focusRow(row.key),
                })
              : null}
          </div>
        );
      })}
    </div>
  );
}
