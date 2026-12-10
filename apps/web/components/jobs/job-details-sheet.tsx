'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Ban, RotateCcw } from 'lucide-react';
import type { JobDto } from '@cloudmedia/shared';
import { JsonView } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { JobStatusBadge } from '@/components/common/badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatDateTime, formatMs, formatRelative } from '@/lib/utils';

export const canRetry = (job: JobDto) => job.status === 'FAILED' || job.status === 'CANCELLED';
export const canCancel = (job: JobDto) => job.status === 'QUEUED' || job.status === 'ACTIVE';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

function When({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <time dateTime={value} title={formatRelative(value)}>
      {formatDateTime(value)}
    </time>
  );
}

export function JobDetailsSheet({
  job,
  open,
  onOpenChange,
  canManage,
  retrying,
  onRetry,
  onCancel,
}: {
  job: JobDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
  retrying: boolean;
  onRetry: (job: JobDto) => void;
  onCancel: (job: JobDto) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl">
        {job ? (
          <>
            <SheetHeader>
              <SheetTitle className="font-mono">{job.type}</SheetTitle>
              <SheetDescription className="flex items-center gap-1 font-mono text-xs">
                <span className="truncate">{job.id}</span>
                <CopyButton value={job.id} variant="ghost" size="icon-xs" toastMessage="Job ID copied" />
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4">
              <dl className="grid grid-cols-2 gap-4">
                <Field label="Status">
                  <JobStatusBadge status={job.status} />
                </Field>
                <Field label="Queue">
                  <Badge variant="outline" className="font-mono">
                    {job.queue}
                  </Badge>
                </Field>
                <Field label="Progress">
                  {job.status === 'ACTIVE' ? (
                    <span className="flex items-center gap-2">
                      <Progress value={job.progress} className="h-1.5" aria-label="Job progress" />
                      <span className="text-xs tabular-nums">{Math.round(job.progress)}%</span>
                    </span>
                  ) : (
                    <span className="tabular-nums">{Math.round(job.progress)}%</span>
                  )}
                </Field>
                <Field label="Attempts">
                  <span className="tabular-nums">{job.attempts}</span>
                </Field>
                <Field label="Asset">
                  {job.assetId ? (
                    <Link href={`/media/${job.assetId}`} className="font-mono text-xs text-primary hover:underline">
                      {job.assetId}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </Field>
                <Field label="Duration">{formatMs(job.durationMs)}</Field>
                <Field label="Created">
                  <When value={job.createdAt} />
                </Field>
                <Field label="Started">
                  <When value={job.startedAt} />
                </Field>
                <Field label="Finished">
                  <When value={job.finishedAt} />
                </Field>
              </dl>

              {job.error ? (
                <section className="space-y-1.5">
                  <h3 className="text-sm font-medium">Error</h3>
                  <pre className="max-h-60 overflow-auto rounded-md border border-destructive/30 bg-destructive/5 p-3 font-mono text-xs whitespace-pre-wrap break-words text-destructive">
                    {job.error}
                  </pre>
                </section>
              ) : null}

              <section className="space-y-1.5">
                <h3 className="text-sm font-medium">Parameters</h3>
                <JsonView value={job.params} />
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-medium">Result</h3>
                {job.result ? <JsonView value={job.result} /> : <p className="text-sm text-muted-foreground">No result yet.</p>}
              </section>
            </div>
            {canManage && (canRetry(job) || canCancel(job)) ? (
              <SheetFooter className="flex-row justify-end border-t">
                {canRetry(job) ? (
                  <Button size="sm" loading={retrying} onClick={() => onRetry(job)}>
                    {retrying ? null : <RotateCcw className="size-4" />}
                    Retry
                  </Button>
                ) : null}
                {canCancel(job) ? (
                  <Button size="sm" variant="destructive" onClick={() => onCancel(job)}>
                    <Ban className="size-4" />
                    Cancel job
                  </Button>
                ) : null}
              </SheetFooter>
            ) : null}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
