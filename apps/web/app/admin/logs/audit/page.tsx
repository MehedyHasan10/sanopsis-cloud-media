import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminAuditLogs } from '@/components/admin/admin-audit-logs';

export const metadata: Metadata = { title: 'Audit logs · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminAuditLogs />
    </Suspense>
  );
}
