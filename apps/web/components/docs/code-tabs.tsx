'use client';

import { useSyncExternalStore } from 'react';
import { CodeBlock } from '@/components/common/code-block';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn, storageGet, storageSet } from '@/lib/utils';
import type { CodeLang, Snippet } from './snippets/common';

export const LANG_LABELS: Record<CodeLang, string> = {
  curl: 'cURL',
  javascript: 'JavaScript',
  sdk: 'JS SDK',
  python: 'Python',
  php: 'PHP',
  bash: 'Shell',
  json: 'JSON',
  html: 'HTML',
  text: 'HTTP',
};

// Preferred language, shared by every tab group on the page and remembered per browser.
const STORAGE_KEY = 'cloudmedia.docs.language';
const listeners = new Set<() => void>();
let preferred: string | null = null;
let loaded = false;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): string | null {
  if (!loaded) {
    preferred = storageGet(STORAGE_KEY);
    loaded = true;
  }
  return preferred;
}

function getServerSnapshot(): string | null {
  return null;
}

function setPreferred(lang: string): void {
  preferred = lang;
  loaded = true;
  storageSet(STORAGE_KEY, lang);
  for (const listener of listeners) listener();
}

/** Language tabs for one example. Picking a language switches every example on the page. */
export function CodeTabs({ snippets, title, className }: { snippets: Snippet[]; title?: string; className?: string }) {
  const pref = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const first = snippets[0];
  if (!first) return null;
  const active = snippets.find((s) => s.lang === pref)?.lang ?? first.lang;

  if (snippets.length === 1) {
    return (
      <div className={cn('space-y-2', className)}>
        {title ? <p className="text-sm font-medium">{title}</p> : null}
        <CodeBlock code={first.code} language={first.label ?? LANG_LABELS[first.lang]} />
      </div>
    );
  }

  return (
    <Tabs value={active} onValueChange={setPreferred} className={cn('gap-0', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-lg border border-b-0 bg-muted/30 px-2 py-1.5">
        {title ? <p className="px-1 text-xs font-medium text-muted-foreground">{title}</p> : null}
        <TabsList className="h-8 bg-transparent p-0" aria-label={title ? `${title} — language` : 'Code language'}>
          {snippets.map((s) => (
            <TabsTrigger key={s.lang} value={s.lang} className="h-7 flex-none px-2.5 text-xs data-[state=active]:bg-background">
              {s.label ?? LANG_LABELS[s.lang]}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {snippets.map((s) => (
        <TabsContent key={s.lang} value={s.lang} className="mt-0">
          <CodeBlock code={s.code} className="rounded-t-none" />
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** Single code sample with a language label (no tabs). */
export function Code({ code, lang, label, className }: { code: string; lang: CodeLang; label?: string; className?: string }) {
  return <CodeBlock code={code} language={label ?? LANG_LABELS[lang]} className={className} />;
}
