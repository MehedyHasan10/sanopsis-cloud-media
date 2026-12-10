'use client';

import { useMemo } from 'react';
import { Activity, BookOpenCheck, LayoutDashboard, Rocket } from 'lucide-react';
import { siteUrl } from '@/components/auth/site-links';
import { Button } from '@/components/ui/button';
import { useConfig } from '@/lib/config';
import { DocsContent } from './docs-content';
import { buildDocsValues } from './docs-values';
import { PublicSiteHeader } from './site-header';

/** Public documentation (no sign-in). Examples always use `<variables>` for project values. */
export function PublicDocsView() {
  const config = useConfig();
  const values = useMemo(() => buildDocsValues(config, { project: null, inApp: false }), [config]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <PublicSiteHeader
        section="Docs"
        homeHref={siteUrl(config, 'docs')}
        links={[
          { label: 'API reference', href: values.links.apiReference, external: true, icon: <BookOpenCheck className="size-4" aria-hidden /> },
          { label: 'Status', href: siteUrl(config, 'status'), icon: <Activity className="size-4" aria-hidden /> },
          { label: 'Dashboard', href: siteUrl(config, 'dashboard'), icon: <LayoutDashboard className="size-4" aria-hidden /> },
        ]}
      />

      <div className="relative isolate overflow-hidden border-b">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute -top-40 left-1/2 h-80 w-[56rem] -translate-x-1/2 rounded-full bg-gradient-to-br from-primary/20 via-primary/5 to-transparent blur-3xl" />
        </div>
        <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
          <p className="text-sm font-medium text-primary">Developer documentation</p>
          <h1 className="mt-2 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">Build with the {config.appName} API</h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-7 text-muted-foreground">
            Upload, manage, transform and deliver images, videos, audio and documents from any language. Everything here works with plain HTTP — the
            JavaScript SDK is optional.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button asChild>
              <a href="#quick-start">
                <Rocket aria-hidden />
                Quick start
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={values.links.apiReference} target="_blank" rel="noreferrer">
                <BookOpenCheck aria-hidden />
                Interactive API reference
              </a>
            </Button>
          </div>
        </div>
      </div>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <DocsContent values={values} mobileTocClassName="sticky top-14 z-30 -mx-4 border-b bg-background/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6" />
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>{config.appName} developer documentation</p>
          <nav aria-label="Footer" className="flex gap-4">
            <a href={siteUrl(config, 'status')} className="hover:text-foreground">
              System status
            </a>
            <a href={values.links.openApi} target="_blank" rel="noreferrer" className="hover:text-foreground">
              OpenAPI JSON
            </a>
            <a href={siteUrl(config, 'dashboard')} className="hover:text-foreground">
              Dashboard
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
