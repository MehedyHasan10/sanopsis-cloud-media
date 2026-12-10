import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageSkeleton } from '@/components/analytics/page-skeleton';
import { JobsView } from '@/components/jobs/jobs-view';

export const metadata: Metadata = { title: 'Processing jobs' };

export default function JobsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} />}>
      <JobsView />
    </Suspense>
  );
}
