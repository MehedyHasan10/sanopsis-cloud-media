import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AiView } from '@/components/ai/ai-view';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'AI Tools' };

export default function AiToolsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[520px] w-full" />}>
      <AiView />
    </Suspense>
  );
}
