import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminSettings } from '@/components/admin/admin-settings';

export const metadata: Metadata = { title: 'Settings · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminSettings />
    </Suspense>
  );
}
