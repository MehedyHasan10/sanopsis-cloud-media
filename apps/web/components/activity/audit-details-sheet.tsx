'use client';

import type { ReactNode } from 'react';
import { UserSearch } from 'lucide-react';
import type { AuditLogDto } from '@cloudmedia/shared';
import { JsonView } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { AUDIT_CATEGORY_LABELS, AUDIT_CATEGORY_VARIANTS, actorLabel, humanizeAction } from '@/components/activity/audit-format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatDateTime, formatRelative } from '@/lib/utils';

function Field({ label, children, copy }: { label: string; children: ReactNode; copy?: string | null }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-sm">
        <span className="min-w-0 break-all">{children}</span>
        {copy ? <CopyButton value={copy} variant="ghost" size="icon-xs" toastMessage={`${label} copied`} /> : null}
      </dd>
    </div>
  );
}

const dash = <span className="text-muted-foreground">—</span>;

export function AuditDetailsSheet({
  log,
  open,
  onOpenChange,
  onFilterActor,
}: {
  log: AuditLogDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFilterActor?: (actorId: string, label: string) => void;
}) {
  const actorId = log ? (log.actor.userId ?? log.actor.apiKeyId) : null;
  const hasMetadata = !!log && Object.keys(log.metadata ?? {}).length > 0;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl">
        {log ? (
          <>
            <SheetHeader>
              <SheetTitle>{humanizeAction(log.action)}</SheetTitle>
              <SheetDescription className="font-mono text-xs">{log.action}</SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4 pb-6">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Time">
                  <time dateTime={log.createdAt}>{formatDateTime(log.createdAt)}</time>
                  <span className="ml-1 text-muted-foreground">({formatRelative(log.createdAt)})</span>
                </Field>
                <Field label="Category">
                  <Badge variant={AUDIT_CATEGORY_VARIANTS[log.category] ?? 'outline'}>{AUDIT_CATEGORY_LABELS[log.category] ?? log.category}</Badge>
                </Field>
                <Field label="Actor">{actorLabel(log)}</Field>
                <Field label={log.actor.apiKeyId ? 'API key ID' : 'User ID'} copy={actorId}>
                  {actorId ? <span className="font-mono text-xs">{actorId}</span> : dash}
                </Field>
                <Field label="Target type">{log.targetType ? humanizeAction(log.targetType) : dash}</Field>
                <Field label="Target ID" copy={log.targetId}>
                  {log.targetId ? <span className="font-mono text-xs">{log.targetId}</span> : dash}
                </Field>
                <Field label="IP address" copy={log.ip}>
                  {log.ip ? <span className="font-mono text-xs">{log.ip}</span> : dash}
                </Field>
                <Field label="Request ID" copy={log.requestId}>
                  {log.requestId ? <span className="font-mono text-xs">{log.requestId}</span> : dash}
                </Field>
                <Field label="Organization ID" copy={log.organizationId}>
                  {log.organizationId ? <span className="font-mono text-xs">{log.organizationId}</span> : dash}
                </Field>
                <Field label="Project ID" copy={log.projectId}>
                  {log.projectId ? <span className="font-mono text-xs">{log.projectId}</span> : dash}
                </Field>
              </dl>

              {log.actor.userId && onFilterActor ? (
                <Button variant="outline" size="sm" onClick={() => onFilterActor(log.actor.userId ?? '', actorLabel(log))}>
                  <UserSearch className="size-4" /> Show all events by this actor
                </Button>
              ) : null}

              <section className="space-y-1.5">
                <h3 className="text-sm font-medium">User agent</h3>
                {log.userAgent ? (
                  <p className="rounded-md border bg-muted/50 p-3 font-mono text-xs break-all">{log.userAgent}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">Not recorded.</p>
                )}
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-medium">Metadata</h3>
                {hasMetadata ? <JsonView value={log.metadata} /> : <p className="text-sm text-muted-foreground">No additional metadata.</p>}
              </section>

              <p className="font-mono text-[11px] text-muted-foreground">Event {log.id}</p>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
