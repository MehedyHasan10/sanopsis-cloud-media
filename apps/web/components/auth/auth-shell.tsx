'use client';

import { Suspense, useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Activity, BookOpen } from 'lucide-react';
import { LogoMark } from '@/components/layout/logo';
import { useAuth } from '@/lib/auth';
import { useConfig } from '@/lib/config';
import { safeNext, siteUrl } from './site-links';
import { ThemeToggle } from './theme-toggle';

const REDIRECT_WHEN_SIGNED_IN = new Set(['/login', '/register']);

/**
 * Sends an already signed-in visitor of /login or /register to `?next=` (same-origin only) or the
 * dashboard. While the session is being restored (`status === 'loading'`) nothing happens, so the
 * form stays usable.
 */
function AuthRedirect() {
  const { status } = useAuth();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const next = params.get('next');

  useEffect(() => {
    if (status !== 'authenticated' || !REDIRECT_WHEN_SIGNED_IN.has(pathname)) return;
    router.replace(safeNext(next) ?? '/overview');
  }, [status, pathname, next, router]);

  return null;
}

/** Centered card layout shared by every authentication page. */
export function AuthShell({ children }: { children: ReactNode }) {
  const config = useConfig();
  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-background">
      {/* Decorative backdrop: soft brand glow + faint grid, theme-aware through tokens. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-[-18rem] h-[36rem] w-[64rem] -translate-x-1/2 rounded-full bg-gradient-to-br from-primary/25 via-primary/10 to-transparent blur-3xl" />
        <div className="absolute bottom-[-14rem] right-[-10rem] h-[28rem] w-[28rem] rounded-full bg-chart-2/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-[size:48px_48px] opacity-40 [mask-image:radial-gradient(ellipse_at_top,black_20%,transparent_70%)]" />
      </div>

      <Suspense fallback={null}>
        <AuthRedirect />
      </Suspense>

      <header className="flex h-16 items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LogoMark />
          <span className="text-[15px]">{config.appName}</span>
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-start justify-center px-4 py-6 sm:items-center sm:py-10">
        <div className="w-full max-w-[420px]">{children}</div>
      </main>

      <footer className="flex flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:px-6">
        <p>{config.appName} — media management and delivery</p>
        <nav aria-label="Resources" className="flex items-center gap-4">
          <a href={siteUrl(config, 'status')} className="inline-flex items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <Activity className="size-3.5" aria-hidden />
            System status
          </a>
          <a href={siteUrl(config, 'docs')} className="inline-flex items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <BookOpen className="size-3.5" aria-hidden />
            Documentation
          </a>
        </nav>
      </footer>
    </div>
  );
}
