'use client';

import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { CATEGORY_LABELS, FORMATS, type AssetCategory } from '@cloudmedia/shared';
import { CATEGORY_ICONS } from '@/components/common/asset-thumb';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AssetCategory[];
const KNOWN = new Set(FORMATS.map((f) => f.format));

/**
 * Allowed-formats multi-select grouped by category. An empty selection means "every supported
 * format". Values are canonical format ids from `FORMATS`; unknown values already stored on the
 * server (e.g. legacy extensions) are listed so they can be removed.
 */
export function FormatPicker({
  id,
  value,
  onChange,
  disabled,
  emptyLabel = 'Every supported format is accepted.',
}: {
  id?: string;
  value: string[];
  onChange: (formats: string[]) => void;
  disabled?: boolean;
  emptyLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const selected = useMemo(() => new Set(value.map((v) => v.toLowerCase())), [value]);
  const unknown = value.filter((v) => !KNOWN.has(v.toLowerCase()));

  const q = query.trim().toLowerCase().replace(/^\./, '');
  const groups = CATEGORIES.map((category) => {
    const all = FORMATS.filter((f) => f.category === category);
    const visible = q ? all.filter((f) => f.format.includes(q) || f.extensions.some((e) => e.includes(q)) || f.mime.includes(q)) : all;
    return { category, all, visible };
  }).filter((g) => g.visible.length > 0);

  const setFormats = (next: Set<string>) => {
    // Keep the FORMATS order for a stable payload, then any unknown values.
    const ordered = FORMATS.map((f) => f.format).filter((f) => next.has(f));
    onChange([...ordered, ...[...next].filter((f) => !KNOWN.has(f))]);
  };

  const toggle = (format: string) => {
    const next = new Set(selected);
    if (next.has(format)) next.delete(format);
    else next.add(format);
    setFormats(next);
  };

  const toggleCategory = (formats: string[], on: boolean) => {
    const next = new Set(selected);
    for (const f of formats) {
      if (on) next.add(f);
      else next.delete(f);
    }
    setFormats(next);
  };

  return (
    <div id={id} className={cn('rounded-lg border', disabled && 'pointer-events-none opacity-60')} aria-disabled={disabled || undefined}>
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm">
          {value.length === 0 ? (
            <span className="text-muted-foreground">{emptyLabel}</span>
          ) : (
            <>
              <span className="font-medium tabular-nums">{value.length}</span>{' '}
              <span className="text-muted-foreground">{value.length === 1 ? 'format allowed' : 'formats allowed'}</span>
            </>
          )}
        </p>
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-48">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search formats"
              aria-label="Search formats"
              className="h-8 pl-8"
            />
          </div>
          {value.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
              Allow all
            </Button>
          ) : null}
        </div>
      </div>
      <div className="max-h-80 divide-y overflow-y-auto">
        {groups.length === 0 ? <p className="p-4 text-center text-sm text-muted-foreground">No format matches “{query}”.</p> : null}
        {groups.map(({ category, all, visible }) => {
          const Icon = CATEGORY_ICONS[category];
          const count = all.filter((f) => selected.has(f.format)).length;
          const state = count === 0 ? false : count === all.length ? true : 'indeterminate';
          const checkboxId = `${id ?? 'formats'}-${category}`;
          return (
            <div key={category} className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id={checkboxId}
                  checked={state}
                  onCheckedChange={(v) => toggleCategory(all.map((f) => f.format), v === true)}
                  aria-label={`Select all ${CATEGORY_LABELS[category].toLowerCase()}`}
                />
                <label htmlFor={checkboxId} className="flex cursor-pointer items-center gap-1.5 text-sm font-medium">
                  <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                  {CATEGORY_LABELS[category]}
                </label>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {count}/{all.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {visible.map((f) => {
                  const on = selected.has(f.format);
                  return (
                    <button
                      key={f.format}
                      type="button"
                      aria-pressed={on}
                      title={`${f.mime} · .${f.extensions.join(', .')}`}
                      onClick={() => toggle(f.format)}
                      className={cn(
                        'rounded-md border px-2 py-0.5 font-mono text-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent hover:text-accent-foreground',
                      )}
                    >
                      {f.format}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {unknown.length > 0 ? (
          <div className="space-y-2 p-3">
            <p className="text-sm font-medium">Other values</p>
            <div className="flex flex-wrap gap-1.5">
              {unknown.map((v) => (
                <span key={v} className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs">
                  {v}
                  <button
                    type="button"
                    className="rounded-sm text-muted-foreground hover:text-foreground"
                    aria-label={`Remove ${v}`}
                    onClick={() => onChange(value.filter((x) => x !== v))}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
