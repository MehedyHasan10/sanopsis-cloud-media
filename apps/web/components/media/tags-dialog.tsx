'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { pluralize } from '@/lib/utils';

export interface TagSuggestion {
  tag: string;
  count?: number;
}

const MAX_TAG_LENGTH = 64;

function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, MAX_TAG_LENGTH);
}

/** Add / remove tags on a selection (POST /assets/bulk with action tag | untag). */
export function TagsDialog({
  open,
  onOpenChange,
  mode,
  count,
  suggestions,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'add' | 'remove';
  count: number;
  suggestions: TagSuggestion[];
  onSubmit: (tags: string[]) => Promise<void>;
}) {
  const [tags, setTags] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setTags([]);
    setInput('');
  };

  const addTags = (raw: string) => {
    const parts = raw.split(',').map(normalizeTag).filter(Boolean);
    if (parts.length === 0) return;
    setTags((prev) => [...prev, ...parts.filter((p) => !prev.includes(p))]);
    setInput('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      if (input.trim()) {
        e.preventDefault();
        addTags(input);
      }
    } else if (e.key === 'Backspace' && input === '' && tags.length > 0) {
      setTags((prev) => prev.slice(0, -1));
    }
  };

  // Text still in the input counts too, so "type + click Add" works without pressing Enter.
  const finalTags = [...new Set([...tags, ...input.split(',').map(normalizeTag).filter(Boolean)])];
  const query = normalizeTag(input);
  const visibleSuggestions = suggestions
    .filter((s) => !tags.includes(s.tag) && (!query || s.tag.includes(query)))
    .slice(0, 24);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (finalTags.length === 0) return;
    setBusy(true);
    try {
      await onSubmit(finalTags);
      reset();
      onOpenChange(false);
    } catch {
      /* the caller reports the error; keep the dialog open */
    } finally {
      setBusy(false);
    }
  };

  const verb = mode === 'add' ? 'Add' : 'Remove';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {verb} tags {mode === 'add' ? 'to' : 'from'} {pluralize(count, 'asset')}
            </DialogTitle>
            <DialogDescription>
              {mode === 'add'
                ? 'Type a tag and press Enter or comma. Tags are stored in lower case.'
                : 'Choose the tags to remove from every selected asset.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="bulk-tags-input">Tags</Label>
            <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
              {tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="gap-1 pr-1">
                  {tag}
                  <button
                    type="button"
                    className="rounded-sm p-0.5 hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <input
                id="bulk-tags-input"
                autoFocus
                autoComplete="off"
                value={input}
                maxLength={MAX_TAG_LENGTH * 4}
                placeholder={tags.length ? '' : mode === 'add' ? 'e.g. campaign, hero' : 'Search tags'}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                onBlur={() => mode === 'add' && input.trim() && addTags(input)}
                className="h-6 min-w-[8rem] flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>

          {visibleSuggestions.length > 0 ? (
            <div className="grid gap-2">
              <p className="text-xs font-medium text-muted-foreground">{mode === 'add' ? 'Existing tags' : 'Tags on the selected assets'}</p>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {visibleSuggestions.map((s) => (
                  <Button
                    key={s.tag}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 rounded-full px-2.5 text-xs"
                    onClick={() => addTags(s.tag)}
                  >
                    <Plus className="size-3" />
                    {s.tag}
                    {s.count !== undefined ? <span className="text-muted-foreground tabular-nums">{s.count}</span> : null}
                  </Button>
                ))}
              </div>
            </div>
          ) : mode === 'remove' && suggestions.length === 0 ? (
            <p className="text-sm text-muted-foreground">The selected assets have no tags.</p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={mode === 'remove' ? 'destructive' : 'default'} loading={busy} disabled={finalTags.length === 0}>
              {verb} {finalTags.length > 0 ? pluralize(finalTags.length, 'tag') : 'tags'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
