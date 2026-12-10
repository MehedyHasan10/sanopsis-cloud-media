'use client';

import { PageHeader } from '@/components/common/page-header';
import { AuditTable } from './audit-table';

export function AdminSecurityLogs() {
  return (
    <div>
      <PageHeader
        title="Security logs"
        description="Sign-ins, failed attempts, lockouts, 2FA changes, password resets, session revocations and other security events across the platform."
      />
      <AuditTable endpoint="/admin/logs/security" sectionKey="security-logs" scope="security" />
    </div>
  );
}
