'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Logo } from './logo';
import { isActivePath, type NavGroup } from './nav';
import { useShell } from './shell-context';

function NavList({ groups, collapsed, onNavigate }: { groups: NavGroup[]; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname() ?? '/';
  return (
    <nav aria-label="Main" className="flex flex-col gap-4 px-2 py-3">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          {collapsed ? (
            <div className="mx-auto my-1 h-px w-6 bg-sidebar-border" aria-hidden />
          ) : (
            <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{group.label}</p>
          )}
          {group.items.map((item) => {
            const active = isActivePath(pathname, item.href);
            const link = (
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-sidebar-foreground outline-none transition-colors',
                  'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                  active && 'bg-sidebar-accent text-sidebar-accent-foreground',
                  collapsed && 'justify-center px-0',
                )}
              >
                <item.icon className={cn('size-4 shrink-0', active ? 'text-sidebar-primary' : 'text-muted-foreground group-hover:text-sidebar-accent-foreground')} aria-hidden />
                {collapsed ? <span className="sr-only">{item.title}</span> : <span className="truncate">{item.title}</span>}
              </Link>
            );
            return collapsed ? (
              <Tooltip key={item.href}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{item.title}</TooltipContent>
              </Tooltip>
            ) : (
              <div key={item.href}>{link}</div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Desktop sidebar (collapsible) + mobile navigation sheet. */
export function Sidebar({ groups, homeHref, header, footer }: { groups: NavGroup[]; homeHref: string; header?: React.ReactNode; footer?: React.ReactNode }) {
  const { collapsed, toggleCollapsed, mobileNavOpen, setMobileNavOpen } = useShell();
  return (
    <>
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[60px]' : 'w-64',
        )}
      >
        <div className={cn('flex h-14 items-center border-b border-sidebar-border px-3', collapsed ? 'justify-center' : 'justify-between')}>
          <Logo href={homeHref} collapsed={collapsed} />
          {!collapsed ? (
            <Button variant="ghost" size="icon-sm" onClick={toggleCollapsed} aria-label="Collapse sidebar">
              <PanelLeftClose className="size-4" />
            </Button>
          ) : null}
        </div>
        {header && !collapsed ? <div className="border-b border-sidebar-border p-2">{header}</div> : null}
        <ScrollArea className="min-h-0 flex-1">
          <NavList groups={groups} collapsed={collapsed} />
        </ScrollArea>
        {footer && !collapsed ? <div className="border-t border-sidebar-border p-2">{footer}</div> : null}
        {collapsed ? (
          <div className="border-t border-sidebar-border p-2">
            <Button variant="ghost" size="icon-sm" className="mx-auto flex" onClick={toggleCollapsed} aria-label="Expand sidebar">
              <PanelLeftOpen className="size-4" />
            </Button>
          </div>
        ) : null}
      </aside>

      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="flex w-[280px] flex-col gap-0 bg-sidebar p-0 sm:max-w-[280px]">
          <SheetHeader className="h-14 justify-center border-b border-sidebar-border px-4 py-0">
            <SheetTitle asChild>
              <div>
                <Logo href={homeHref} />
              </div>
            </SheetTitle>
            <SheetDescription className="sr-only">Navigation</SheetDescription>
          </SheetHeader>
          {header ? <div className="border-b border-sidebar-border p-2">{header}</div> : null}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <NavList groups={groups} collapsed={false} onNavigate={() => setMobileNavOpen(false)} />
          </div>
          {footer ? <div className="border-t border-sidebar-border p-2">{footer}</div> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
