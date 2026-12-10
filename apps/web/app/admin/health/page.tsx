import type { Metadata } from 'next';
import { AdminHealth } from '@/components/admin/admin-health';

export const metadata: Metadata = { title: 'Server health · Admin' };

export default function Page() {
  return <AdminHealth />;
}
