'use client';

import { PageHeader } from '@/components/common/page-header';
import { AuditTable } from './audit-table';

export function AdminAuditLogs() {
  return (
    <div>
      <PageHeader
        title="Audit logs"
        description="Every recorded change on the platform: data operations, administrative actions, security and system events. Select a row for full details."
      />
      <AuditTable endpoint="/admin/logs/audit" sectionKey="audit-logs" scope="audit" />
    </div>
  );
}
