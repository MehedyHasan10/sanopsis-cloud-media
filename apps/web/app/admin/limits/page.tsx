import type { Metadata } from 'next';
import { AdminLimits } from '@/components/admin/admin-limits';

export const metadata: Metadata = { title: 'API limits · Admin' };

export default function Page() {
  return <AdminLimits />;
}
