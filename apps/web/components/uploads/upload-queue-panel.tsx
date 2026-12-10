'use client';

import { memo, useRef } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  File as FileIcon,
  Folder,
  Loader2,
  PauseCircle,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { extensionOf, formatForExtension } from '@cloudmedia/shared';
import { AssetThumb, CATEGORY_ICONS } from '@/components/common/asset-thumb';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn, formatBytes, formatDuration, pluralize } from '@/lib/utils';
import { useUploadActions, useUploads, type UploadItem } from './upload-provider';

function percent(item: UploadItem): number {
  return Math.max(0, Math.min(100, Math.floor(item.progress * 100)));
}

function statusText(item: UploadItem): string {
  switch (item.status) {
    case 'queued':
      return item.resumable && item.loaded > 0 ? `Waiting to resume at ${percent(item)}%` : 'Queued';
    case 'uploading': {
      const parts = [`${percent(item)}%`];
      if (item.speed && item.speed > 0) {
        parts.push(`${formatBytes(item.speed)}/s`);
        const remaining = (item.size - item.loaded) / item.speed;
        if (Number.isFinite(remaining) && remaining > 0) parts.push(`${formatDuration(remaining)} left`);
      }
      return parts.join(' · ');
    }
    case 'processing':
      return item.asset ? 'Processing — scanning the file…' : 'Processing…';
    case 'done':
      if (item.duplicate) return 'Already uploaded — existing asset reused';
      if (item.asset && item.asset.status !== 'READY') return 'Uploaded — still processing';
      return 'Uploaded';
    case 'error':
      return item.error ?? 'Upload failed';
    case 'cancelled':
      return 'Cancelled';
    case 'interrupted':
      return item.loaded > 0
        ? `Interrupted at ${percent(item)}% — select the same file to resume`
        : 'Interrupted — select the same file to resume';
  }
}

function statusClass(item: UploadItem): string {
  switch (item.status) {
    case 'error':
      return 'text-destructive';
    case 'done':
      return item.duplicate ? 'text-info' : 'text-success';
    case 'interrupted':
      return 'text-warning';
    default:
      return 'text-muted-foreground';
  }
}

function RowThumb({ item }: { item: UploadItem }) {
  const badge =
    item.status === 'done' ? (
      <CheckCircle2 className="size-3.5 text-success" aria-hidden />
    ) : item.status === 'error' ? (
      <AlertCircle className="size-3.5 text-destructive" aria-hidden />
    ) : item.status === 'interrupted' ? (
      <PauseCircle className="size-3.5 text-warning" aria-hidden />
    ) : null;
  const category = formatForExtension(extensionOf(item.name))?.category;
  const Icon = category ? CATEGORY_ICONS[category] : FileIcon;
  return (
    <div className="relative shrink-0">
      {item.asset ? (
        <AssetThumb asset={item.asset} className="size-10 rounded-md border" />
      ) : (
        <div className="flex size-10 items-center justify-center rounded-md border bg-muted text-muted-foreground">
          <Icon className="size-5" aria-hidden />
        </div>
      )}
      {badge ? <span className="absolute -right-1 -bottom-1 rounded-full bg-popover p-px">{badge}</span> : null}
    </div>
  );
}

const UploadRow = memo(function UploadRow({ item }: { item: UploadItem }) {
  const { cancel, retry, remove, resumeWithFile, discardInterrupted } = useUploadActions();
  const fileInput = useRef<HTMLInputElement>(null);
  const location = item.folder ? item.folder : 'Home';
  const showBar = item.status === 'uploading' || item.status === 'processing' || ((item.status === 'queued' || item.status === 'interrupted') && item.loaded > 0);
  const cancellable = item.status === 'queued' || item.status === 'uploading' || (item.status === 'processing' && !item.asset);

  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <RowThumb item={item} />
      <div className="min-w-0 flex-1 space-y-1">
        {item.status === 'done' && item.asset ? (
          <Link href={`/media/${item.asset.id}`} className="block truncate text-sm font-medium hover:underline focus-visible:underline focus-visible:outline-none" title={item.relativePath || item.name}>
            {item.name}
          </Link>
        ) : (
          <p className="truncate text-sm font-medium" title={item.relativePath || item.name}>
            {item.name}
          </p>
        )}
        <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <Folder className="size-3 shrink-0" aria-hidden />
          <span className="truncate" title={location}>
            {location}
          </span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{formatBytes(item.size)}</span>
        </p>
        {showBar ? (
          <Progress
            value={item.status === 'processing' ? 100 : percent(item)}
            className="h-1.5"
            aria-label={`Upload progress of ${item.name}`}
            indicatorClassName={cn(item.status === 'processing' && 'animate-pulse', item.status === 'interrupted' && 'bg-warning')}
          />
        ) : null}
        <p className={cn('text-xs break-words tabular-nums', statusClass(item))}>{statusText(item)}</p>
        {item.status === 'error' && item.requestId ? (
          <p className="truncate font-mono text-[11px] text-muted-foreground" title={item.requestId}>
            Request ID {item.requestId}
          </p>
        ) : null}
        {item.status === 'interrupted' ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) resumeWithFile(item.id, file);
              }}
            />
            <Button size="sm" variant="outline" className="h-7" onClick={() => fileInput.current?.click()}>
              <Upload className="size-3.5" aria-hidden /> Select file to resume
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" onClick={() => discardInterrupted(item.id)}>
              <Trash2 className="size-3.5" aria-hidden /> Discard
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {cancellable ? (
          <Button size="icon-xs" variant="ghost" aria-label={`Cancel upload of ${item.name}`} title="Cancel" onClick={() => cancel(item.id)}>
            <X />
          </Button>
        ) : null}
        {item.status === 'error' || item.status === 'cancelled' ? (
          <Button size="icon-xs" variant="ghost" aria-label={`Retry upload of ${item.name}`} title="Retry" onClick={() => retry(item.id)}>
            <RotateCcw />
          </Button>
        ) : null}
        {item.status === 'done' || item.status === 'error' || item.status === 'cancelled' ? (
          <Button size="icon-xs" variant="ghost" aria-label={`Remove ${item.name} from the list`} title="Remove" onClick={() => remove(item.id)}>
            <X />
          </Button>
        ) : null}
      </div>
    </li>
  );
});

/** Floating upload queue (bottom-right; bottom sheet on small screens). */
export function UploadQueuePanel() {
  const { items, activeCount, panelOpen, setPanelOpen, clearFinished } = useUploads();
  if (items.length === 0) return null;

  let done = 0;
  let failed = 0;
  let interrupted = 0;
  let cancelled = 0;
  let totalBytes = 0;
  let loadedBytes = 0;
  for (const item of items) {
    if (item.status === 'done') done += 1;
    else if (item.status === 'error') failed += 1;
    else if (item.status === 'interrupted') interrupted += 1;
    else if (item.status === 'cancelled') cancelled += 1;
    if (item.status === 'queued' || item.status === 'uploading' || item.status === 'processing' || item.status === 'done') {
      totalBytes += item.size;
      loadedBytes += item.status === 'done' ? item.size : item.loaded;
    }
  }
  const total = items.length - cancelled - interrupted;
  const finished = done + failed + cancelled;
  const overall = totalBytes > 0 ? Math.floor((loadedBytes / totalBytes) * 100) : 0;

  let title: string;
  if (activeCount > 0) title = `Uploading ${pluralize(activeCount, 'file')}`;
  else if (failed > 0) title = `${pluralize(done, 'upload')} complete, ${failed} failed`;
  else if (done > 0) title = `${pluralize(done, 'upload')} complete`;
  else if (interrupted > 0) title = pluralize(interrupted, 'interrupted upload');
  else title = 'Uploads';

  const subtitle =
    activeCount > 0
      ? `${done} of ${total} done · ${formatBytes(loadedBytes)} of ${formatBytes(totalBytes)}`
      : interrupted > 0
        ? `${pluralize(interrupted, 'upload')} waiting for the original file`
        : totalBytes > 0
          ? `${formatBytes(totalBytes)} in total`
          : null;

  const HeaderIcon = activeCount > 0 ? Loader2 : failed > 0 ? AlertCircle : interrupted > 0 && done === 0 ? PauseCircle : CheckCircle2;
  const headerIconClass =
    activeCount > 0 ? 'animate-spin text-primary' : failed > 0 ? 'text-destructive' : interrupted > 0 && done === 0 ? 'text-warning' : 'text-success';

  const liveText = `${done} of ${total} ${total === 1 ? 'upload' : 'uploads'} complete${failed ? `, ${failed} failed` : ''}${interrupted ? `, ${interrupted} interrupted` : ''}.`;

  const close = () => {
    clearFinished();
    if (interrupted > 0) setPanelOpen(false);
  };

  return (
    <section
      aria-label="Uploads"
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 flex max-h-[70dvh] flex-col overflow-hidden rounded-t-xl border-t bg-popover text-popover-foreground shadow-2xl',
        'pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[26rem] sm:rounded-xl sm:border sm:pb-0',
      )}
    >
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveText}
      </p>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setPanelOpen(!panelOpen)}
          aria-expanded={panelOpen}
          aria-controls="upload-queue-list"
        >
          <HeaderIcon className={cn('size-5 shrink-0', headerIconClass)} aria-hidden />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{title}</span>
            {subtitle ? <span className="block truncate text-xs text-muted-foreground tabular-nums">{subtitle}</span> : null}
          </span>
        </button>
        {finished > 0 && panelOpen ? (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={clearFinished}>
            Clear finished
          </Button>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={panelOpen ? 'Collapse uploads panel' : 'Expand uploads panel'}
          onClick={() => setPanelOpen(!panelOpen)}
        >
          {panelOpen ? <ChevronDown /> : <ChevronUp />}
        </Button>
        {activeCount === 0 ? (
          <Button size="icon-xs" variant="ghost" aria-label="Close uploads panel" onClick={close}>
            <X />
          </Button>
        ) : null}
      </div>
      {activeCount > 0 ? <Progress value={overall} className="h-1 rounded-none" aria-label="Overall upload progress" /> : null}
      {panelOpen ? (
        <ul id="upload-queue-list" className="min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain border-t sm:max-h-[22rem]">
          {items.map((item) => (
            <UploadRow key={item.id} item={item} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
