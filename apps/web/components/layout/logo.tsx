'use client';

import Link from 'next/link';
import { useConfig } from '@/lib/config';
import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M9.5 20.5a4.5 4.5 0 0 1 .6-8.96A6 6 0 0 1 21.7 13a3.75 3.75 0 0 1 .8 7.5h-13Z" fill="#fff" />
      <path d="m13 18 2.2-2.6 1.6 1.8 1.2-1.4L20 18h-7Z" className="fill-primary" />
    </svg>
  );
}

export function Logo({ href = '/overview', collapsed, className }: { href?: string; collapsed?: boolean; className?: string }) {
  const { appName } = useConfig();
  return (
    <Link href={href} className={cn('flex items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      <LogoMark />
      {collapsed ? <span className="sr-only">{appName}</span> : <span className="truncate text-[15px]">{appName}</span>}
    </Link>
  );
}
