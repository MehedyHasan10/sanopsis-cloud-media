import { Suspense } from 'react';
import type { Metadata } from 'next';
import { MediaLibrary } from '@/components/media/media-library';
import { MediaLibraryFallback } from '@/components/media/media-library-fallback';

export const metadata: Metadata = { title: 'Media Library' };

export default function MediaPage() {
  return (
    <Suspense fallback={<MediaLibraryFallback />}>
      <MediaLibrary />
    </Suspense>
  );
}
