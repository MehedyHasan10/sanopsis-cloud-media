import { CopyButton } from '@/components/common/copy-button';
import { cn } from '@/lib/utils';

export function CodeBlock({ code, language, className, copy = true }: { code: string; language?: string; className?: string; copy?: boolean }) {
  return (
    <div className={cn('group relative rounded-lg border bg-muted/50', className)}>
      {language ? (
        <div className="border-b px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground">{language}</div>
      ) : null}
      <pre className="overflow-x-auto p-3 text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
      {copy ? (
        <div className="absolute right-2 top-1.5 opacity-80 transition group-hover:opacity-100">
          <CopyButton value={code} variant="ghost" size="icon-xs" />
        </div>
      ) : null}
    </div>
  );
}

export function JsonView({ value, className }: { value: unknown; className?: string }) {
  let text: string;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return (
    <pre className={cn('max-h-96 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs leading-relaxed', className)}>{text}</pre>
  );
}
