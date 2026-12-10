'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/auth';
import { LogoMark } from './logo';

export function FullScreenLoader({ label = 'Loading your workspace…' }: { label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4" aria-busy="true">
      <LogoMark className="size-10" />
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" /> {label}
      </div>
    </div>
  );
}

/** Protects dashboard/admin routes: waits for the session restore, redirects to /login when signed out. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status, restoreError, retryRestore } = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const search = useSearchParams();

  useEffect(() => {
    if (status === 'unauthenticated' && !restoreError) {
      const qs = search?.toString();
      const next = `${pathname}${qs ? `?${qs}` : ''}`;
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    }
  }, [status, restoreError, pathname, search, router]);

  if (status === 'authenticated') return <>{children}</>;
  if (status === 'unauthenticated' && restoreError) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
        <CloudOff className="size-10 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">Cannot reach the API</h1>
        <p className="max-w-md text-sm text-muted-foreground">{restoreError}</p>
        <div className="flex gap-2">
          <Button onClick={retryRestore}>
            <RefreshCw className="size-4" /> Retry
          </Button>
          <Button variant="outline" onClick={() => router.replace('/login')}>
            Go to sign in
          </Button>
        </div>
      </div>
    );
  }
  return <FullScreenLoader label={status === 'loading' ? 'Restoring your session…' : 'Redirecting to sign in…'} />;
}
