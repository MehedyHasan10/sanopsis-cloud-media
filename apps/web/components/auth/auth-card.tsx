import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

type Tone = 'primary' | 'success' | 'warning' | 'destructive';

const TONES: Record<Tone, string> = {
  primary: 'bg-primary/10 text-primary ring-primary/20',
  success: 'bg-success/10 text-success ring-success/20',
  warning: 'bg-warning/10 text-warning ring-warning/20',
  destructive: 'bg-destructive/10 text-destructive ring-destructive/20',
};

/** Card used by every auth screen: optional icon badge, title, description, body and a footer line. */
export function AuthCard({
  title,
  description,
  icon: Icon,
  tone = 'primary',
  children,
  footer,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="rounded-xl border bg-card/95 p-6 text-card-foreground shadow-sm shadow-primary/5 backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:p-8">
        {Icon ? (
          <div className={cn('mb-5 flex size-11 items-center justify-center rounded-xl ring-1', TONES[tone])}>
            <Icon className="size-5" aria-hidden />
          </div>
        ) : null}
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <div className="mt-1.5 text-sm text-muted-foreground">{description}</div> : null}
        {children ? <div className="mt-6">{children}</div> : null}
      </div>
      {footer ? <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div> : null}
    </div>
  );
}

/** Placeholder shown while a page that reads search params is suspended. */
export function AuthCardSkeleton() {
  return (
    <div className="rounded-xl border bg-card p-6 sm:p-8" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="mt-3 h-4 w-64 max-w-full" />
      <div className="mt-8 space-y-4">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}
