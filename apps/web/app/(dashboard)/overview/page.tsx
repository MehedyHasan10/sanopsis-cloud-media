import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OverviewView } from '@/components/overview/overview-view';
import { PageSkeleton } from '@/components/analytics/page-skeleton';

export const metadata: Metadata = { title: 'Overview' };

export default function OverviewPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <OverviewView />
    </Suspense>
  );
}
