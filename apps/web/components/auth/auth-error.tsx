'use client';

import { AlertCircle, Clock, WifiOff } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { isApiError } from '@/lib/api/client';
import { errorMessage } from '@/lib/errors';

/** `details.retryAfterSeconds` of a 429 response, rounded up; null otherwise. */
export function retryAfterSeconds(err: unknown): number | null {
  if (!isApiError(err) || err.status !== 429) return null;
  const details = err.details;
  if (details && typeof details === 'object' && 'retryAfterSeconds' in details) {
    const value = (details as { retryAfterSeconds: unknown }).retryAfterSeconds;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.ceil(value);
  }
  return null;
}

export function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** Inline error for auth forms: server message, rate-limit wait time, connectivity hint, request id. */
export function AuthErrorAlert({ error, title }: { error: unknown; title?: string }) {
  if (!error) return null;
  const api = isApiError(error) ? error : null;
  const wait = retryAfterSeconds(error);
  const offline = api?.status === 0;
  const Icon = offline ? WifiOff : api?.status === 429 ? Clock : AlertCircle;
  const heading = title ?? (offline ? 'Cannot reach the server' : api?.status === 429 ? 'Too many attempts' : undefined);
  return (
    <Alert variant="destructive" aria-live="assertive">
      <Icon aria-hidden />
      {heading ? <AlertTitle>{heading}</AlertTitle> : null}
      <AlertDescription>
        <p>{errorMessage(error)}</p>
        {wait ? <p>Try again in {formatWait(wait)}.</p> : null}
        {api?.requestId ? <p className="font-mono text-xs opacity-80">Request ID {api.requestId}</p> : null}
      </AlertDescription>
    </Alert>
  );
}
