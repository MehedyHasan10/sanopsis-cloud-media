import { Suspense } from 'react';
import type { Metadata } from 'next';
import { CATEGORY_LABELS } from '@cloudmedia/shared';
import { MediaLibrary } from '@/components/media/media-library';
import { MediaLibraryFallback } from '@/components/media/media-library-fallback';

export const metadata: Metadata = { title: CATEGORY_LABELS.AUDIO };

export default function AudioPage() {
  return (
    <Suspense fallback={<MediaLibraryFallback />}>
      <MediaLibrary category="AUDIO" />
    </Suspense>
  );
}
