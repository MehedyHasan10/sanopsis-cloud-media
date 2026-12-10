'use client';

import type { ReactNode } from 'react';
import { LogoMark } from '@/components/layout/logo';
import { ThemeToggle } from '@/components/auth/theme-toggle';
import { useConfig } from '@/lib/config';
import { cn } from '@/lib/utils';

export interface SiteHeaderLink {
  label: string;
  href: string;
  icon?: ReactNode;
  external?: boolean;
}

/**
 * Minimal header for the public sections (status page, documentation) that live outside the
 * dashboard shell. Links are absolute because these sections may be served on their own hosts.
 */
export function PublicSiteHeader({ section, homeHref, links, className }: { section: string; homeHref: string; links: SiteHeaderLink[]; className?: string }) {
  const { appName } = useConfig();
  return (
    <header className={cn('sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70', className)}>
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 sm:px-6">
        <a href={homeHref} className="flex min-w-0 items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <LogoMark className="size-7" />
          <span className="truncate text-[15px]">{appName}</span>
          <span className="hidden rounded-md border bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground min-[380px]:inline">{section}</span>
        </a>
        <nav aria-label={`${section} navigation`} className="ml-auto flex items-center gap-0.5 sm:gap-1">
          {links.map((link) => (
            <a
              key={link.label}
              href={link.href}
              {...(link.external ? { target: '_blank', rel: 'noreferrer' } : {})}
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5"
            >
              {link.icon}
              <span className={cn(link.icon ? 'sr-only sm:not-sr-only' : undefined)}>{link.label}</span>
            </a>
          ))}
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
