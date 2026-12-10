import type { Metadata } from 'next';
import { AdminOverview } from '@/components/admin/admin-overview';

export const metadata: Metadata = { title: 'Overview · Admin' };

export default function Page() {
  return <AdminOverview />;
}
