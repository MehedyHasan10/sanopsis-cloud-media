import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageSkeleton } from '@/components/analytics/page-skeleton';
import { ActivityView } from '@/components/activity/activity-view';

export const metadata: Metadata = { title: 'Activity logs' };

export default function ActivityPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} />}>
      <ActivityView />
    </Suspense>
  );
}
