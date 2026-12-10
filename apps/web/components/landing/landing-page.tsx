'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BookOpen, Check, LayoutDashboard } from 'lucide-react';
import { siteUrl } from '@/components/auth/site-links';
import { ThemeToggle } from '@/components/auth/theme-toggle';
import { LogoMark } from '@/components/layout/logo';
import { OVERALL } from '@/components/status/status-meta';
import { Button } from '@/components/ui/button';
import type { SystemStatus } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { useConfig } from '@/lib/config';
import { qk } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { DevelopersSection, FeaturesSection, FormatsSection, PipelineSection } from './landing-sections';
import { UrlLab } from './url-lab';

const NAV = [
  { label: 'How it works', href: '#pipeline' },
  { label: 'Features', href: '#features' },
  { label: 'Formats', href: '#formats' },
  { label: 'Developers', href: '#developers' },
];

const TONE_DOT = {
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  info: 'bg-info',
  muted: 'bg-muted-foreground',
} as const;

/**
 * Public home page. Everything it states about this deployment (status, version, enabled
 * features, supported formats, transformation parameters) is read from the server or from the
 * shared contracts at render time, never written into the copy.
 */
export function LandingPage() {
  const config = useConfig();
  const { status: authStatus } = useAuth();
  const status = useQuery({
    queryKey: qk.system.status,
    queryFn: ({ signal }) => api.get<SystemStatus>('/system/status', { auth: false, signal }),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const signedIn = authStatus === 'authenticated';
  const registrationOpen = status.data?.capabilities.registration !== false;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip">
      <Header signedIn={signedIn} registrationOpen={registrationOpen} />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative isolate">
          <HeroBackdrop />
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-14 px-4 pb-20 pt-14 sm:px-6 sm:pt-20 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-10 lg:pb-28 lg:pt-24">
            <div className="text-center lg:text-left">
              <StatusPill status={status.data} />
              <h1 className="mt-6 text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                Your media, shaped by a URL.{' '}
                <span className="bg-gradient-to-r from-primary via-chart-6 to-chart-4 bg-clip-text text-transparent">Served from servers you own.</span>
              </h1>
              <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-muted-foreground lg:mx-0">
                {config.appName} stores, transforms and delivers images, video, audio and documents. Resize, crop, convert and stream by editing a link. It is
                fully self-hosted, with signed delivery, malware scanning and analytics built in.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
                {signedIn ? (
                  <Button asChild size="lg" className="h-11 w-full px-6 text-base sm:w-auto">
                    <Link href="/overview">
                      <LayoutDashboard aria-hidden /> Open dashboard
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="lg" className="group h-11 w-full px-6 text-base shadow-lg shadow-primary/25 sm:w-auto">
                    <Link href={registrationOpen ? '/register' : '/login'}>
                      {registrationOpen ? 'Get started' : 'Sign in'}
                      <ArrowRight className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
                    </Link>
                  </Button>
                )}
                <Button asChild size="lg" variant="outline" className="h-11 w-full px-6 text-base sm:w-auto">
                  <a href={siteUrl(config, 'docs')}>
                    <BookOpen aria-hidden /> Read the docs
                  </a>
                </Button>
              </div>
              <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground lg:justify-start">
                {['No third-party media service', 'Any S3-compatible storage', 'Private by default'].map((item) => (
                  <li key={item} className="flex items-center gap-1.5 whitespace-nowrap">
                    <Check className="size-4 text-success" aria-hidden />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <UrlLab className="mx-auto w-full max-w-xl lg:max-w-none" />
          </div>
        </section>

        <PipelineSection status={status.data} />
        <FeaturesSection status={status.data} />
        <FormatsSection />
        <DevelopersSection />

        {/* Closing call to action */}
        <section className="px-4 py-20 sm:px-6 sm:py-28">
          <div className="relative isolate mx-auto max-w-5xl overflow-hidden rounded-3xl bg-gradient-to-br from-primary via-chart-6 to-chart-4 px-6 py-14 text-center text-white shadow-2xl shadow-primary/20 sm:px-12 sm:py-20">
            <div
              aria-hidden
              className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_20%,rgba(255,255,255,0.25),transparent_45%),radial-gradient(circle_at_80%_90%,rgba(255,255,255,0.18),transparent_40%)]"
            />
            <div
              aria-hidden
              className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgba(255,255,255,0.08)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.08)_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]"
            />
            <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">Bring your media home.</h2>
            <p className="mx-auto mt-4 max-w-xl text-base text-white/85 sm:text-lg">
              Create a project, invite your team and get a delivery URL for every file in minutes, on infrastructure you control.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              {signedIn ? (
                <Link
                  href="/overview"
                  className="inline-flex h-11 items-center gap-2 rounded-md bg-white px-6 text-base font-medium text-primary shadow-lg transition-transform hover:scale-[1.02] motion-reduce:transition-none"
                >
                  <LayoutDashboard className="size-4" aria-hidden /> Open dashboard
                </Link>
              ) : (
                <>
                  {registrationOpen ? (
                    <Link
                      href="/register"
                      className="inline-flex h-11 items-center gap-2 rounded-md bg-white px-6 text-base font-medium text-primary shadow-lg transition-transform hover:scale-[1.02] motion-reduce:transition-none"
                    >
                      Create your account <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  ) : null}
                  <Link
                    href="/login"
                    className="inline-flex h-11 items-center rounded-md border border-white/40 px-6 text-base font-medium text-white transition-colors hover:bg-white/10"
                  >
                    Sign in
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>
      </main>

      <Footer version={status.data?.version} />
    </div>
  );
}

function Header({ signedIn, registrationOpen }: { signedIn: boolean; registrationOpen: boolean }) {
  const config = useConfig();
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <LogoMark />
          <span className="text-[15px]">{config.appName}</span>
        </Link>
        <nav aria-label="Home page sections" className="ml-6 hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              {item.label}
            </a>
          ))}
          <a
            href={siteUrl(config, 'docs')}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            Docs
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          {signedIn ? (
            <Button asChild size="sm">
              <Link href="/overview">
                <LayoutDashboard aria-hidden /> Dashboard
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild size="sm" variant="ghost" className={cn(!registrationOpen && 'hidden')}>
                <Link href="/login">Sign in</Link>
              </Button>
              <Button asChild size="sm">
                <Link href={registrationOpen ? '/register' : '/login'}>{registrationOpen ? 'Get started' : 'Sign in'}</Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function StatusPill({ status }: { status: SystemStatus | undefined }) {
  const config = useConfig();
  if (!status) return <span className="inline-block h-7" aria-hidden />;
  const meta = OVERALL[status.status];
  return (
    <a
      href={siteUrl(config, 'status')}
      className="group inline-flex items-center gap-2 rounded-full border bg-background/85 py-1 pl-2 pr-3 text-sm shadow-sm transition-colors hover:border-primary/40"
    >
      <span className="relative flex size-2.5">
        <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none', TONE_DOT[meta.tone])} />
        <span className={cn('relative inline-flex size-2.5 rounded-full', TONE_DOT[meta.tone])} />
      </span>
      <span className="font-medium">{meta.label}</span>
      <span className="text-muted-foreground">· v{status.version}</span>
      <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
    </a>
  );
}

function glow(token: string, percent: number): string {
  return `radial-gradient(closest-side, color-mix(in oklab, var(${token}) ${percent}%, transparent), transparent)`;
}

function HeroBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      {/* Soft glows are radial gradients (no blur filter), so drifting them only moves composited layers. */}
      <div className="absolute -left-56 -top-56 size-[46rem] animate-drift will-change-transform motion-reduce:animate-none" style={{ background: glow('--primary', 32) }} />
      <div className="absolute -right-48 -top-6 size-[42rem] animate-drift-slow will-change-transform motion-reduce:animate-none" style={{ background: glow('--chart-4', 22) }} />
      <div className="absolute -bottom-72 left-1/4 size-[40rem] animate-drift will-change-transform [animation-delay:-8s] motion-reduce:animate-none" style={{ background: glow('--chart-2', 22) }} />
      <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-[size:56px_56px] opacity-50 [mask-image:radial-gradient(ellipse_at_top,black_15%,transparent_65%)]" />
    </div>
  );
}

function Footer({ version }: { version: string | undefined }) {
  const config = useConfig();
  const apiReference = config.apiUrl ? `${config.apiUrl.replace(/\/+$/, '')}/api/docs` : null;
  const columns = [
    {
      title: 'Product',
      links: [
        { label: 'How it works', href: '#pipeline' },
        { label: 'Features', href: '#features' },
        { label: 'Formats', href: '#formats' },
      ],
    },
    {
      title: 'Developers',
      links: [
        { label: 'Documentation', href: siteUrl(config, 'docs') },
        ...(apiReference ? [{ label: 'API reference', href: apiReference }] : []),
        { label: 'System status', href: siteUrl(config, 'status') },
      ],
    },
    {
      title: 'Account',
      links: [
        { label: 'Sign in', href: '/login' },
        { label: 'Create account', href: '/register' },
        { label: 'Dashboard', href: '/overview' },
      ],
    },
  ];
  return (
    <footer className="border-t bg-muted/20">
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-10 px-4 py-14 sm:grid-cols-3 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="col-span-2 sm:col-span-3 md:col-span-1">
          <Link href="/" className="inline-flex items-center gap-2 font-semibold tracking-tight">
            <LogoMark />
            {config.appName}
          </Link>
          <p className="mt-3 max-w-xs text-sm text-muted-foreground">Self-hosted media storage, transformation and delivery.</p>
        </div>
        {columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <p className="text-sm font-semibold">{column.title}</p>
            <ul className="mt-3 space-y-2">
              {column.links.map((link) => (
                <li key={link.label}>
                  <a href={link.href} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-5 text-xs text-muted-foreground sm:px-6">
          © {new Date().getFullYear()} {config.appName}
          {version ? ` · v${version}` : ''}
        </p>
      </div>
    </footer>
  );
}
