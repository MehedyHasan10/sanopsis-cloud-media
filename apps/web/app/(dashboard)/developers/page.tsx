import type { Metadata } from 'next';
import { DevelopersView } from '@/components/docs/developers-view';

export const metadata: Metadata = { title: 'Developer Documentation' };

export default function DevelopersPage() {
  return <DevelopersView />;
}
