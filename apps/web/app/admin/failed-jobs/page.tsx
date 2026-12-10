import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminFailedJobs } from '@/components/admin/admin-failed-jobs';

export const metadata: Metadata = { title: 'Failed jobs · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminFailedJobs />
    </Suspense>
  );
}
