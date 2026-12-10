'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Editable list of strings (CORS origins, eager transformations, …). Each entry is normalised and
 * validated before it is added; `validate` returns an error message or null.
 */
export function StringListEditor({
  id,
  value,
  onChange,
  placeholder,
  validate,
  normalize = (v) => v.trim(),
  max,
  disabled,
  emptyText,
  addLabel = 'Add',
  mono = true,
}: {
  id?: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  validate?: (value: string) => string | null;
  normalize?: (value: string) => string;
  max?: number;
  disabled?: boolean;
  emptyText?: string;
  addLabel?: string;
  mono?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const full = max !== undefined && value.length >= max;

  const add = () => {
    const item = normalize(draft);
    if (!item) return;
    if (value.includes(item)) {
      setError('This entry is already in the list');
      return;
    }
    const problem = validate?.(item) ?? null;
    if (problem) {
      setError(problem);
      return;
    }
    onChange([...value, item]);
    setDraft('');
    setError(null);
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          placeholder={placeholder}
          disabled={disabled || full}
          aria-invalid={error ? true : undefined}
          aria-describedby={error && id ? `${id}-error` : undefined}
          className={cn(mono && 'font-mono text-xs md:text-xs')}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={add} disabled={disabled || full || !draft.trim()}>
          <Plus className="size-4" />
          {addLabel}
        </Button>
      </div>
      {error ? (
        <p id={id ? `${id}-error` : undefined} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {value.length === 0 ? (
        emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null
      ) : (
        <ul className="divide-y rounded-md border">
          {value.map((item, index) => (
            <li key={`${item}-${index}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className={cn('min-w-0 break-all text-sm', mono && 'font-mono text-xs')}>{item}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={disabled}
                aria-label={`Remove ${item}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {max !== undefined && value.length > 0 ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          {value.length} / {max}
        </p>
      ) : null}
    </div>
  );
}
