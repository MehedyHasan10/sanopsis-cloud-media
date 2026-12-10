'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api, type Query } from '@/lib/api/client';
import type { AnalyticsExportFormat } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { saveBlob } from '@/lib/utils';

const FORMATS: Array<{ format: AnalyticsExportFormat; label: string }> = [
  { format: 'csv', label: 'CSV' },
  { format: 'xlsx', label: 'XLSX' },
  { format: 'pdf', label: 'PDF' },
];

/** CSV / XLSX / PDF download of the current analytics selection (GET /analytics/export). */
export function ExportButtons({ query, from, to, disabled }: { query: Query; from: string; to: string; disabled?: boolean }) {
  const [busy, setBusy] = useState<AnalyticsExportFormat | null>(null);

  const run = async (format: AnalyticsExportFormat) => {
    setBusy(format);
    try {
      const { blob, filename } = await api.blob('/analytics/export', { query: { ...query, format } });
      saveBlob(blob, filename ?? `cloudmedia-analytics-${from}-${to}.${format}`);
      toast.success(`Analytics exported as ${format.toUpperCase()}`);
    } catch (err) {
      toastError(err, 'Export failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div role="group" aria-label="Export analytics" className="flex items-center gap-1.5">
      {FORMATS.map(({ format, label }) => (
        <Button
          key={format}
          variant="outline"
          size="sm"
          loading={busy === format}
          disabled={disabled || (busy !== null && busy !== format)}
          onClick={() => void run(format)}
          aria-label={`Export as ${label}`}
        >
          {busy === format ? null : <Download className="size-4" aria-hidden />}
          {label}
        </Button>
      ))}
    </div>
  );
}
