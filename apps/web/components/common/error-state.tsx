'use client';

import { AlertTriangle, Lock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api/client';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';

/** Full error state for a failed query: server message, HTTP status and request id, plus retry. */
export function ErrorState({
  error,
  title,
  onRetry,
  className,
  compact = false,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
}) {
  const apiError = error instanceof ApiRequestError ? error : null;
  const forbidden = apiError?.status === 403;
  const notFound = apiError?.status === 404;
  const heading =
    title ?? (forbidden ? 'You do not have access to this' : notFound ? 'Not found' : apiError?.status === 0 ? 'Cannot reach the server' : 'Something went wrong');
  const Icon = forbidden ? Lock : AlertTriangle;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-destructive/30 bg-destructive/5 text-center',
        compact ? 'gap-1 px-4 py-4' : 'gap-2 px-6 py-10',
        className,
      )}
    >
      <Icon className={cn('text-destructive', compact ? 'size-5' : 'size-8')} aria-hidden />
      <p className="font-medium">{heading}</p>
      <p className="max-w-lg text-sm text-muted-foreground">{errorMessage(error)}</p>
      {apiError && (apiError.status || apiError.requestId) ? (
        <p className="font-mono text-xs text-muted-foreground">
          {apiError.status ? `HTTP ${apiError.status}` : null}
          {apiError.status && apiError.requestId ? ' · ' : null}
          {apiError.requestId ? `Request ID ${apiError.requestId}` : null}
        </p>
      ) : null}
      {onRetry ? (
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          <RefreshCw className="size-4" /> Try again
        </Button>
      ) : null}
    </div>
  );
}
