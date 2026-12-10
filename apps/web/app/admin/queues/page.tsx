import type { Metadata } from 'next';
import { AdminQueues } from '@/components/admin/admin-queues';

export const metadata: Metadata = { title: 'Workers & queues · Admin' };

export default function Page() {
  return <AdminQueues />;
}
