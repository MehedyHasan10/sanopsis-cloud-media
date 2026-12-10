import type { ReactNode } from 'react';
import { Info, Lightbulb, Link as LinkIcon, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cn } from '@/lib/utils';

/** Top-level documentation section (an entry of the table of contents). */
export function DocSection({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 space-y-6 border-t pt-10 first:border-t-0 first:pt-0">
      <header className="space-y-2">
        <h2 id={`${id}-title`} className="group flex items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {title}
          <a href={`#${id}`} className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Link to ${title}`}>
            <LinkIcon className="size-4" aria-hidden />
          </a>
        </h2>
        {lead ? <div className="max-w-3xl text-[15px] leading-7 text-muted-foreground">{lead}</div> : null}
      </header>
      {children}
    </section>
  );
}

/** Second-level heading with its own anchor (also listed in the table of contents). */
export function DocSubsection({ id, title, children, className }: { id: string; title: string; children: ReactNode; className?: string }) {
  return (
    <div id={id} className={cn('scroll-mt-24 space-y-4', className)}>
      <h3 className="group flex items-center gap-2 text-base font-semibold tracking-tight sm:text-lg">
        {title}
        <a href={`#${id}`} className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Link to ${title}`}>
          <LinkIcon className="size-3.5" aria-hidden />
        </a>
      </h3>
      {children}
    </div>
  );
}

export function P({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('max-w-3xl text-sm leading-7 text-foreground/90', className)}>{children}</p>;
}

export function C({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] break-words text-foreground">{children}</code>;
}

export function UL({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('max-w-3xl list-disc space-y-1.5 pl-5 text-sm leading-6 text-foreground/90 marker:text-muted-foreground', className)}>{children}</ul>;
}

const METHOD_CLASSES: Record<string, string> = {
  GET: 'border-info/30 bg-info/10 text-info',
  POST: 'border-success/30 bg-success/10 text-success',
  PUT: 'border-warning/30 bg-warning/10 text-warning',
  PATCH: 'border-warning/30 bg-warning/10 text-warning',
  DELETE: 'border-destructive/30 bg-destructive/10 text-destructive',
};

export function Method({ method }: { method: string }) {
  return (
    <span className={cn('inline-flex w-[3.75rem] shrink-0 justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold', METHOD_CLASSES[method] ?? 'border-border bg-muted')}>
      {method}
    </span>
  );
}

export interface EndpointRow {
  method: string;
  path: string;
  description: ReactNode;
}

/** Compact endpoint list: method badge, path and what it does. */
export function EndpointTable({ rows, className }: { rows: EndpointRow[]; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-lg border', className)}>
      <ul className="divide-y">
        {rows.map((row) => (
          <li key={`${row.method} ${row.path}`} className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex min-w-0 items-center gap-2 sm:w-[46%] sm:shrink-0">
              <Method method={row.method} />
              <code className="min-w-0 truncate font-mono text-[13px]" title={row.path}>
                {row.path}
              </code>
            </div>
            <div className="min-w-0 text-sm text-muted-foreground">{row.description}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Simple responsive table for reference data. */
export function RefTable({ head, rows, className, caption }: { head: ReactNode[]; rows: ReactNode[][]; className?: string; caption?: string }) {
  return (
    <div className={cn('overflow-x-auto rounded-lg border', className)}>
      <table className="w-full min-w-[560px] border-collapse text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((cells, r) => (
            <tr key={r} className="align-top">
              {cells.map((cell, c) => (
                <td key={c} className={cn('px-3 py-2', c === 0 && 'whitespace-nowrap')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CALLOUTS: Record<'info' | 'warning' | 'tip', { variant: 'info' | 'warning' | 'success'; icon: LucideIcon }> = {
  info: { variant: 'info', icon: Info },
  warning: { variant: 'warning', icon: TriangleAlert },
  tip: { variant: 'success', icon: Lightbulb },
};

export function Callout({ tone = 'info', title, children }: { tone?: 'info' | 'warning' | 'tip'; title?: string; children: ReactNode }) {
  const { variant, icon: Icon } = CALLOUTS[tone];
  return (
    <Alert variant={variant} role="note" className="max-w-3xl">
      <Icon aria-hidden />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription className="text-foreground/85 [&_p]:leading-6">{children}</AlertDescription>
    </Alert>
  );
}

/** Numbered step with a title. */
export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="relative pl-10">
      <span className="absolute left-0 top-0 flex size-7 items-center justify-center rounded-full border bg-background font-mono text-xs font-semibold text-primary" aria-hidden>
        {n}
      </span>
      <h4 className="pt-0.5 text-sm font-semibold">{title}</h4>
      <div className="mt-2 space-y-3">{children}</div>
    </li>
  );
}
