'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowLeft, Menu, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { RouteBreadcrumbs } from './breadcrumbs';
import { ADMIN_NAV, ADMIN_NAV_ITEMS } from './nav';
import { ShellProvider, useShell } from './shell-context';
import { Sidebar } from './sidebar';
import { ThemeToggle } from './theme-toggle';
import { UserMenu } from './user-menu';

function AdminBody({ children }: { children: ReactNode }) {
  const { setMobileNavOpen } = useShell();
  return (
    <div className="flex min-h-dvh bg-background">
      <Sidebar
        groups={ADMIN_NAV}
        homeHref="/admin"
        header={
          <div className="flex items-center gap-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
            <ShieldCheck className="size-3.5" /> Super admin
          </div>
        }
        footer={
          <Button variant="ghost" size="sm" className="w-full justify-start" asChild>
            <Link href="/overview">
              <ArrowLeft className="size-4" /> Back to dashboard
            </Link>
          </Button>
        }
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>
            <Menu className="size-5" />
          </Button>
          <Badge variant="destructive" className="hidden sm:inline-flex">
            Admin
          </Badge>
          <div className="min-w-0 flex-1">
            <RouteBreadcrumbs items={ADMIN_NAV_ITEMS} root={{ label: 'Admin', href: '/admin' }} />
          </div>
          <ThemeToggle />
          <UserMenu admin />
        </header>
        <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Admin panel chrome; only renders for platform super admins. */
export function AdminShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.platformRole !== 'SUPER_ADMIN') {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
        <ShieldAlert className="size-10 text-destructive" aria-hidden />
        <h1 className="text-xl font-semibold">Super admin access required</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          The admin panel is only available to platform administrators. Your account ({user?.email}) does not have this role.
        </p>
        <Button asChild>
          <Link href="/overview">Back to dashboard</Link>
        </Button>
      </div>
    );
  }
  return (
    <ShellProvider>
      <AdminBody>{children}</AdminBody>
    </ShellProvider>
  );
}
