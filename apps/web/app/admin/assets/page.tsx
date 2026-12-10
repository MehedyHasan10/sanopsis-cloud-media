import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminAssets } from '@/components/admin/admin-assets';

export const metadata: Metadata = { title: 'Assets · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminAssets />
    </Suspense>
  );
}
