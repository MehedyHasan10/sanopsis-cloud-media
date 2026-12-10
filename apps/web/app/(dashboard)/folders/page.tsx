import { Suspense } from 'react';
import type { Metadata } from 'next';
import { FoldersView } from '@/components/folders/folders-view';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Folders' };

export default function FoldersPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      }
    >
      <FoldersView />
    </Suspense>
  );
}
