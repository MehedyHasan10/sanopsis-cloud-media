import type { Metadata } from 'next';
import { StatusView } from '@/components/status/status-view';

export const metadata: Metadata = { title: 'System Status' };

export default function StatusPage() {
  return <StatusView />;
}
