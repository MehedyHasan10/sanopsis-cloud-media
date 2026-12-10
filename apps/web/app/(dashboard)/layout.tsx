'use client';

import { Suspense, type ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { AuthGate, FullScreenLoader } from '@/components/layout/auth-gate';
import { UploadProvider } from '@/components/uploads/upload-provider';
import { WorkspaceProvider } from '@/lib/workspace';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <AuthGate>
        <WorkspaceProvider>
          <UploadProvider>
            <AppShell>{children}</AppShell>
          </UploadProvider>
        </WorkspaceProvider>
      </AuthGate>
    </Suspense>
  );
}
