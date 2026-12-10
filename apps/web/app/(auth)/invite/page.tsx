import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthCardSkeleton } from '@/components/auth/auth-card';
import { InviteView } from '@/components/auth/invite-view';

export const metadata: Metadata = { title: 'Accept invitation' };

export default function Page() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <InviteView />
    </Suspense>
  );
}
