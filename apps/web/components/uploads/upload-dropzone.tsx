'use client';

import { useRef, useState, type ComponentProps, type DragEvent, type ReactNode } from 'react';
import { ChevronDown, FileUp, FolderUp, Upload, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn, pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { useUploadActions } from './upload-provider';

interface DroppedFile {
  file: File;
  relativePath: string;
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

function readFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

/** Recursively collects files; readEntries returns at most ~100 entries per call, so it is called until empty. */
async function walkEntry(entry: FileSystemEntry, topLevel: boolean, out: DroppedFile[], failures: { count: number }): Promise<void> {
  if (entry.isFile) {
    try {
      const file = await readFile(entry as FileSystemFileEntry);
      out.push({ file, relativePath: topLevel ? '' : entry.fullPath.replace(/^\/+/, '') });
    } catch {
      failures.count += 1;
    }
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    let batch: FileSystemEntry[];
    try {
      batch = await readBatch(reader);
    } catch {
      failures.count += 1;
      return;
    }
    if (batch.length === 0) break;
    for (const child of batch) await walkEntry(child, false, out, failures);
  }
}

/**
 * Reads a drop: directories are walked through the File System entries API (relative paths are
 * preserved); otherwise falls back to `dataTransfer.files`. Everything that needs the live
 * DataTransfer is captured synchronously before the first await.
 */
function collectDrop(dataTransfer: DataTransfer): Promise<{ files: DroppedFile[]; unreadable: number }> {
  const fallback: DroppedFile[] = Array.from(dataTransfer.files ?? []).map((file) => ({ file, relativePath: '' }));
  const list = dataTransfer.items ? Array.from(dataTransfer.items).filter((item) => item.kind === 'file') : [];
  type Source = { kind: 'entry'; entry: FileSystemEntry } | { kind: 'file'; file: File | null };
  const sources = list.map((item): Source => {
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    return entry ? { kind: 'entry', entry } : { kind: 'file', file: item.getAsFile() };
  });
  if (sources.length === 0 || sources.every((s) => s.kind === 'file')) return Promise.resolve({ files: fallback, unreadable: 0 });
  return (async () => {
    const out: DroppedFile[] = [];
    const failures = { count: 0 };
    for (const source of sources) {
      if (source.kind === 'entry') await walkEntry(source.entry, true, out, failures);
      else if (source.file) out.push({ file: source.file, relativePath: '' });
    }
    return { files: out, unreadable: failures.count };
  })();
}

/**
 * Drop target for files and whole folders. Shows an overlay while files are dragged over it and
 * enqueues the drop into the global upload queue (folder structure is recreated under `folder`).
 */
export function UploadDropzone({
  folder,
  disabled,
  className,
  children,
}: {
  folder?: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { addFiles } = useUploadActions();
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const target = folder ? folder.replace(/^\/+|\/+$/g, '') : '';

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    depth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    // Always prevent the browser from opening the file in the tab.
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event) || disabled) return;
    event.stopPropagation();
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    depth.current = 0;
    setDragging(false);
    if (disabled) return;
    void collectDrop(event.dataTransfer)
      .then(({ files, unreadable }) => {
        if (unreadable > 0) toast.error(`${pluralize(unreadable, 'item')} could not be read`, { description: 'Check that the files are accessible and try again.' });
        if (files.length) addFiles(files, { folder: target });
      })
      .catch(() => toast.error('The dropped files could not be read'));
  };

  return (
    <div className={cn('relative', className)} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {children}
      {dragging ? (
        <div
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-background/85 p-6 backdrop-blur-[2px]"
          aria-hidden
        >
          <div className="flex max-w-sm flex-col items-center gap-2 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <UploadCloud className="size-6" />
            </div>
            <p className="text-sm font-semibold">Drop files or folders to upload</p>
            <p className="max-w-full truncate text-xs text-muted-foreground">
              to <span className="font-medium text-foreground">{target || 'Home'}</span>
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type ButtonProps = ComponentProps<typeof Button>;

/** "Upload" button with a menu: upload files / upload a folder (keeps the folder structure). */
export function UploadButton({
  folder,
  variant = 'default',
  size = 'default',
  className,
  label = 'Upload',
}: {
  folder?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  className?: string;
  label?: string;
}) {
  const { openFilePicker } = useUploadActions();
  const { projectId, can } = useWorkspace();
  const allowed = !!projectId && can('upload');
  const iconOnly = typeof size === 'string' && size.startsWith('icon');
  const target = folder ? folder.replace(/^\/+|\/+$/g, '') : '';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={variant}
          size={size}
          className={className}
          disabled={!allowed}
          aria-label={iconOnly ? label : undefined}
          title={allowed ? undefined : 'You do not have permission to upload to this project'}
        >
          <Upload aria-hidden />
          {iconOnly ? null : (
            <>
              {label}
              <ChevronDown className="-mr-1 opacity-70" aria-hidden />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={() => openFilePicker({ folder: target })}>
          <FileUp aria-hidden /> Upload files
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openFilePicker({ folder: target, directory: true })}>
          <FolderUp aria-hidden /> Upload folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
