'use client';

import { Suspense, type ReactNode } from 'react';
import { AdminShell } from '@/components/layout/admin-shell';
import { AuthGate, FullScreenLoader } from '@/components/layout/auth-gate';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <AuthGate>
        <AdminShell>{children}</AdminShell>
      </AuthGate>
    </Suspense>
  );
}
