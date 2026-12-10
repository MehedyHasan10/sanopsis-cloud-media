import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminSecurityLogs } from '@/components/admin/admin-security-logs';

export const metadata: Metadata = { title: 'Security logs · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminSecurityLogs />
    </Suspense>
  );
}
