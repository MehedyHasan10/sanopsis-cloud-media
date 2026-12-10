import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthCardSkeleton } from '@/components/auth/auth-card';
import { VerifyEmailView } from '@/components/auth/verify-email-view';

export const metadata: Metadata = { title: 'Verify email' };

export default function Page() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <VerifyEmailView />
    </Suspense>
  );
}
