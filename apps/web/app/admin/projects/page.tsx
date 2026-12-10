import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminProjects } from '@/components/admin/admin-projects';

export const metadata: Metadata = { title: 'Projects · Admin' };

export default function Page() {
  return (
    <Suspense>
      <AdminProjects />
    </Suspense>
  );
}
