import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthCardSkeleton } from '@/components/auth/auth-card';
import { ConfirmEmailView } from '@/components/auth/confirm-email-view';

export const metadata: Metadata = { title: 'Confirm email change' };

export default function Page() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <ConfirmEmailView />
    </Suspense>
  );
}
