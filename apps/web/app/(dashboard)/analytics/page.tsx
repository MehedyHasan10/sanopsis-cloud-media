import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AnalyticsView } from '@/components/analytics/analytics-view';
import { PageSkeleton } from '@/components/analytics/page-skeleton';

export const metadata: Metadata = { title: 'Analytics' };

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={8} />}>
      <AnalyticsView />
    </Suspense>
  );
}
