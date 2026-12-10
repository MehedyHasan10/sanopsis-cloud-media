'use client';

import { useId, useMemo, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import type { TagCount } from '@/lib/api-contract-extensions';
import { cn, formatNumber } from '@/lib/utils';
import { MAX_TAGS, normalizeTag, tagError } from './asset-utils';

/**
 * Chips input for asset tags: Enter or comma adds, Backspace on an empty field removes the last
 * chip, pasted comma lists are split. Tags are normalized like the server (trimmed, lower case).
 */
export function TagsInput({
  id,
  value,
  onChange,
  suggestions = [],
  disabled = false,
  invalid = false,
}: {
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: TagCount[];
  disabled?: boolean;
  invalid?: boolean;
}) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = (raw: string[]) => {
    const next = [...value];
    for (const item of raw) {
      const tag = normalizeTag(item);
      if (!tag) continue;
      const problem = tagError(tag);
      if (problem) {
        setError(problem);
        return false;
      }
      if (next.includes(tag)) continue;
      if (next.length >= MAX_TAGS) {
        setError(`An asset can have at most ${MAX_TAGS} tags`);
        return false;
      }
      next.push(tag);
    }
    setError(null);
    if (next.length !== value.length) onChange(next);
    return true;
  };

  const remove = (tag: string) => {
    setError(null);
    onChange(value.filter((t) => t !== tag));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (draft.trim() && add([draft])) setDraft('');
    } else if (e.key === 'Backspace' && !draft && value.length) {
      e.preventDefault();
      remove(value[value.length - 1]!);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes(',') && !text.includes('\n')) return;
    e.preventDefault();
    if (add(text.split(/[,\n]/))) setDraft('');
  };

  const query = normalizeTag(draft);
  const visibleSuggestions = useMemo(() => {
    const chosen = new Set(value);
    return suggestions.filter((s) => !chosen.has(s.tag) && (!query || s.tag.includes(query))).slice(0, 8);
  }, [suggestions, value, query]);

  return (
    <div className="space-y-2">
      <div
        className={cn(
          'flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30',
          (invalid || error) && 'border-destructive',
          disabled && 'pointer-events-none opacity-50',
        )}
      >
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-secondary py-0.5 pr-1 pl-2 text-xs font-medium text-secondary-foreground">
            {tag}
            <button
              type="button"
              onClick={() => remove(tag)}
              disabled={disabled}
              className="rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Remove tag ${tag}`}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={inputId}
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            if (draft.trim() && add([draft])) setDraft('');
          }}
          placeholder={value.length ? 'Add tag…' : 'Type a tag and press Enter'}
          autoComplete="off"
          aria-invalid={invalid || !!error || undefined}
          aria-describedby={`${inputId}-hint`}
          className="h-6 min-w-[8rem] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <p id={`${inputId}-hint`} className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
        {error ?? `Press Enter or comma to add · ${value.length}/${MAX_TAGS} tags`}
      </p>
      {visibleSuggestions.length && !disabled ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Suggested tags">
          <span className="text-xs text-muted-foreground">{query ? 'Matching tags:' : 'Popular in this project:'}</span>
          {visibleSuggestions.map((s) => (
            <button
              key={s.tag}
              type="button"
              onClick={() => {
                if (add([s.tag])) setDraft('');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-xs text-muted-foreground outline-none hover:border-solid hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-3" aria-hidden />
              {s.tag}
              <span className="tabular-nums opacity-70">{formatNumber(s.count)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
