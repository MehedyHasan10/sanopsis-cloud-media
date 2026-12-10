'use client';

import { useEffect, useMemo, useState } from 'react';
import { ListTree } from 'lucide-react';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface TocItem {
  id: string;
  title: string;
  children?: Array<{ id: string; title: string }>;
}

/** Table of contents, in document order. Ids must match the DocSection / DocSubsection ids. */
export const DOCS_TOC: TocItem[] = [
  {
    id: 'quick-start',
    title: 'Quick start',
    children: [
      { id: 'base-urls', title: 'Base URLs' },
      { id: 'first-upload', title: 'Your first upload' },
    ],
  },
  {
    id: 'authentication',
    title: 'Authentication',
    children: [
      { id: 'api-keys', title: 'API keys' },
      { id: 'dashboard-sessions', title: 'Dashboard sessions' },
      { id: 'signed-uploads', title: 'Signed uploads' },
    ],
  },
  {
    id: 'uploading',
    title: 'Uploading',
    children: [
      { id: 'upload-single', title: 'Single upload' },
      { id: 'upload-bulk', title: 'Bulk upload' },
      { id: 'upload-browser', title: 'Browser uploads' },
      { id: 'upload-resumable', title: 'Resumable uploads' },
    ],
  },
  {
    id: 'assets',
    title: 'Managing assets',
    children: [
      { id: 'assets-list', title: 'List & search' },
      { id: 'assets-update', title: 'Update, delete & restore' },
      { id: 'assets-versions', title: 'Versions' },
      { id: 'assets-sharing', title: 'Share links & signed URLs' },
    ],
  },
  {
    id: 'transformations',
    title: 'Transformations',
    children: [
      { id: 'transform-syntax', title: 'Syntax' },
      { id: 'transform-reference', title: 'Parameter reference' },
      { id: 'transform-effects', title: 'Effects' },
      { id: 'transform-examples', title: 'Examples' },
    ],
  },
  {
    id: 'delivery',
    title: 'Delivery URLs',
    children: [
      { id: 'delivery-grammar', title: 'URL structure' },
      { id: 'delivery-video', title: 'Video & streaming' },
      { id: 'delivery-signed', title: 'Signed delivery' },
      { id: 'delivery-domains', title: 'Custom domains' },
    ],
  },
  {
    id: 'webhooks',
    title: 'Webhooks',
    children: [
      { id: 'webhook-events', title: 'Events' },
      { id: 'webhook-payload', title: 'Payload' },
      { id: 'webhook-verify', title: 'Verifying signatures' },
    ],
  },
  {
    id: 'errors',
    title: 'Errors & rate limits',
    children: [
      { id: 'error-format', title: 'Error format' },
      { id: 'rate-limits', title: 'Rate limits & retries' },
      { id: 'api-reference', title: 'API reference' },
    ],
  },
];

/** Tracks the heading closest above the top of the viewport (works with any scroll container). */
function useActiveId(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      let current = ids[0] ?? null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= 140) current = id;
        else break;
      }
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    schedule();
    // Capture phase: also receives scroll events of nested scroll containers (e.g. the dashboard main area).
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      document.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [ids]);
  return active;
}

function scrollToId(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.history.replaceState(null, '', `#${id}`);
}

export function DocsToc({ items, className }: { items: TocItem[]; className?: string }) {
  const ids = useMemo(() => items.flatMap((item) => [item.id, ...(item.children ?? []).map((c) => c.id)]), [items]);
  const parentOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      map.set(item.id, item.id);
      for (const child of item.children ?? []) map.set(child.id, item.id);
    }
    return map;
  }, [items]);
  const active = useActiveId(ids);
  const activeParent = active ? parentOf.get(active) : null;

  return (
    <nav aria-label="On this page" className={className}>
      <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <ListTree className="size-3.5" aria-hidden />
        On this page
      </p>
      <ul className="space-y-0.5 border-l text-sm">
        {items.map((item) => {
          const open = activeParent === item.id;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={active === item.id ? 'location' : undefined}
                className={cn(
                  '-ml-px block border-l-2 py-1 pl-3 transition-colors outline-none focus-visible:text-foreground focus-visible:underline',
                  open ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {item.title}
              </a>
              {item.children?.length && open ? (
                <ul className="mb-1 space-y-0.5">
                  {item.children.map((child) => (
                    <li key={child.id}>
                      <a
                        href={`#${child.id}`}
                        aria-current={active === child.id ? 'location' : undefined}
                        className={cn(
                          'block py-0.5 pl-6 text-[13px] transition-colors outline-none hover:text-foreground focus-visible:underline',
                          active === child.id ? 'text-primary' : 'text-muted-foreground',
                        )}
                      >
                        {child.title}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Compact section picker for small screens. */
export function DocsTocMobile({ items, className }: { items: TocItem[]; className?: string }) {
  const ids = useMemo(() => items.flatMap((item) => [item.id, ...(item.children ?? []).map((c) => c.id)]), [items]);
  const active = useActiveId(ids);
  return (
    <div className={className}>
      <Select value={active ?? undefined} onValueChange={scrollToId}>
        <SelectTrigger className="w-full bg-background" aria-label="Jump to section">
          <ListTree className="size-4" aria-hidden />
          <SelectValue placeholder="Jump to section" />
        </SelectTrigger>
        <SelectContent className="max-h-[60dvh]">
          {items.map((item) => (
            <SelectGroup key={item.id}>
              <SelectLabel>{item.title}</SelectLabel>
              <SelectItem value={item.id}>{item.title} — overview</SelectItem>
              {(item.children ?? []).map((child) => (
                <SelectItem key={child.id} value={child.id} className="pl-6">
                  {child.title}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
