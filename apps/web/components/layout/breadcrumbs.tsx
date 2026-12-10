'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { isActivePath, type NavItem } from './nav';

/** Breadcrumbs derived from the route: [root] / section / sub-page. */
export function RouteBreadcrumbs({ items, root }: { items: NavItem[]; root?: { label: string; href: string } }) {
  const pathname = usePathname() ?? '/';
  // Longest matching nav entry wins (/admin/logs/system over /admin).
  const section = [...items].sort((a, b) => b.href.length - a.href.length).find((item) => isActivePath(pathname, item.href));
  const crumbs: Array<{ label: string; href?: string }> = [];
  if (root) crumbs.push({ label: root.label, href: root.href });
  if (section) {
    const nested = pathname !== section.href;
    crumbs.push({ label: section.title, href: nested ? section.href : undefined });
    if (nested) {
      const sub = pathname.slice(section.href.length + 1).split('/')[0] ?? '';
      const label =
        section.href === '/media' ? 'Asset' : section.href === '/projects' ? 'Project settings' : sub.length > 24 ? 'Details' : sub.replace(/-/g, ' ');
      crumbs.push({ label });
    }
  }
  if (!crumbs.length) return null;
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((crumb, i) => (
          <Fragment key={`${crumb.label}-${i}`}>
            {i > 0 ? <BreadcrumbSeparator className="hidden md:block" /> : null}
            <BreadcrumbItem className={i < crumbs.length - 1 ? 'hidden truncate md:inline-flex' : 'truncate'}>
              {crumb.href && i < crumbs.length - 1 ? (
                <BreadcrumbLink asChild>
                  <Link href={crumb.href}>{crumb.label}</Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="truncate capitalize">{crumb.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
