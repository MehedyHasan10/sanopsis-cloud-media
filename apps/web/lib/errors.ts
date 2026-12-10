import { toast } from 'sonner';
import { ApiRequestError } from '@/lib/api/client';

export function errorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (err instanceof ApiRequestError) return err.message || fallback;
  if (err instanceof Error) return err.message || fallback;
  if (typeof err === 'string') return err;
  return fallback;
}

export function errorRequestId(err: unknown): string | undefined {
  return err instanceof ApiRequestError ? err.requestId : undefined;
}

/** Shows the server's `message` in a toast (request id as description when available). */
export function toastError(err: unknown, fallback?: string): void {
  if (err instanceof ApiRequestError && err.error === 'Aborted') return;
  const requestId = errorRequestId(err);
  toast.error(errorMessage(err, fallback), requestId ? { description: `Request ID: ${requestId}` } : undefined);
}

/** True for 403/404 responses, used to render "not available" states instead of hard errors. */
export function isForbidden(err: unknown): boolean {
  return err instanceof ApiRequestError && err.status === 403;
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiRequestError && err.status === 404;
}
