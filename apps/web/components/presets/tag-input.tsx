'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Tags are stored lower-case and may contain letters, digits, spaces and _ . : - (server rule). */
export function normalizeTag(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ .:-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Chip input for tags: Enter, comma or Tab adds; Backspace on an empty input removes the last tag. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder = 'Add a tag…',
  max = 50,
  maxLength = 64,
  disabled,
}: {
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
  max?: number;
  maxLength?: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState('');

  const commit = (raw: string) => {
    const additions = raw
      .split(',')
      .map((t) => normalizeTag(t).slice(0, maxLength))
      .filter(Boolean);
    if (additions.length === 0) return;
    const next = [...value];
    for (const tag of additions) if (!next.includes(tag) && next.length < max) next.push(tag);
    onChange(next);
    setDraft('');
  };

  return (
    <div
      className={cn(
        'flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      {value.map((tag) => (
        <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
          {tag}
          <button
            type="button"
            className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Remove tag ${tag}`}
            onClick={() => onChange(value.filter((t) => t !== tag))}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        disabled={disabled || value.length >= max}
        placeholder={value.length >= max ? `At most ${max} tags` : value.length ? '' : placeholder}
        className="min-w-[8rem] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
        onChange={(e) => {
          const next = e.target.value;
          if (next.includes(',')) commit(next);
          else setDraft(next);
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === 'Tab') && draft.trim()) {
            e.preventDefault();
            commit(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => commit(draft)}
      />
    </div>
  );
}
