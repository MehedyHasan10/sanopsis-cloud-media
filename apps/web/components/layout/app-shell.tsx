'use client';

import type { ReactNode } from 'react';
import { Menu, Search } from 'lucide-react';
import { UploadQueuePanel } from '@/components/uploads/upload-queue-panel';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { RouteBreadcrumbs } from './breadcrumbs';
import { CommandPalette } from './command-palette';
import { DASHBOARD_NAV, DASHBOARD_NAV_ITEMS } from './nav';
import { NotificationCenter } from './notification-center';
import { ShellProvider, useShell } from './shell-context';
import { ShortcutsDialog, useGlobalShortcuts } from './shortcuts';
import { Sidebar } from './sidebar';
import { ThemeToggle } from './theme-toggle';
import { UserMenu } from './user-menu';
import { OrganizationSwitcher, ProjectSwitcher } from './workspace-switchers';

function Topbar() {
  const { setMobileNavOpen, setPaletteOpen, setShortcutsOpen } = useShell();
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-4">
      <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>
        <Menu className="size-5" />
      </Button>
      <div className="hidden items-center gap-1 md:flex">
        <OrganizationSwitcher />
        <span className="text-muted-foreground/60" aria-hidden>
          /
        </span>
      </div>
      <ProjectSwitcher className="max-w-[46vw] sm:max-w-[260px]" />
      <div className="ml-2 hidden min-w-0 flex-1 xl:block">
        <RouteBreadcrumbs items={DASHBOARD_NAV_ITEMS} />
      </div>
      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="hidden h-8 w-56 justify-start gap-2 text-muted-foreground lg:flex"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search (Ctrl+K)"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search…</span>
          <Kbd>Ctrl K</Kbd>
        </Button>
        <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Search" onClick={() => setPaletteOpen(true)}>
          <Search className="size-4" />
        </Button>
        <NotificationCenter />
        <ThemeToggle />
        <UserMenu onShowShortcuts={() => setShortcutsOpen(true)} />
      </div>
    </header>
  );
}

function ShellBody({ children }: { children: ReactNode }) {
  useGlobalShortcuts();
  return (
    <div className="flex min-h-dvh bg-background">
      <a href="#main" className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <Sidebar groups={DASHBOARD_NAV} homeHref="/overview" header={<OrganizationSwitcher className="w-full max-w-none md:hidden" />} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <div className="border-b px-4 py-2 xl:hidden">
          <RouteBreadcrumbs items={DASHBOARD_NAV_ITEMS} />
        </div>
        <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
      <CommandPalette />
      <ShortcutsDialog />
      <UploadQueuePanel />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <ShellBody>{children}</ShellBody>
    </ShellProvider>
  );
}
