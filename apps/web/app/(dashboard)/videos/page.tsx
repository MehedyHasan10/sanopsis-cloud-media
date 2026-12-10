import { Suspense } from 'react';
import type { Metadata } from 'next';
import { CATEGORY_LABELS } from '@cloudmedia/shared';
import { MediaLibrary } from '@/components/media/media-library';
import { MediaLibraryFallback } from '@/components/media/media-library-fallback';

export const metadata: Metadata = { title: CATEGORY_LABELS.VIDEO };

export default function VideosPage() {
  return (
    <Suspense fallback={<MediaLibraryFallback />}>
      <MediaLibrary category="VIDEO" />
    </Suspense>
  );
}
