import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminOrganizations } from '@/components/admin/admin-organizations';

export const metadata: Metadata = { title: 'Organizations · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminOrganizations />
    </Suspense>
  );
}
