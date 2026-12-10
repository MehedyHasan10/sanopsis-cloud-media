import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Skeleton } from '@/components/ui/skeleton';
import { StudioView } from '@/components/studio/studio-view';

export const metadata: Metadata = { title: 'Transformation Studio' };

export default function StudioPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[520px] w-full" />}>
      <StudioView />
    </Suspense>
  );
}
