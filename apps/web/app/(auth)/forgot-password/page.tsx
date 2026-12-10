import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthCardSkeleton } from '@/components/auth/auth-card';
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form';

export const metadata: Metadata = { title: 'Forgot password' };

export default function Page() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
