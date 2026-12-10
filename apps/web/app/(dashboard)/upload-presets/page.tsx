import type { Metadata } from 'next';
import { PresetsView } from '@/components/presets/presets-view';

export const metadata: Metadata = { title: 'Upload presets' };

export default function UploadPresetsPage() {
  return <PresetsView />;
}
