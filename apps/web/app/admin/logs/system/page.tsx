import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminSystemLogs } from '@/components/admin/admin-system-logs';

export const metadata: Metadata = { title: 'System logs · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminSystemLogs />
    </Suspense>
  );
}
