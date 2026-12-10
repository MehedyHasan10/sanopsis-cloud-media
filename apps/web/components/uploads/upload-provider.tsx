'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { createUploadEngine, type UploadEngine } from './upload-engine';
import { isActiveUpload, type UploadItem, type UploadOptions } from './upload-types';
import { acceptAttribute, normalizeFolderPath } from './upload-utils';

export type { UploadItem, UploadOptions, UploadStatus } from './upload-types';

export type UploadFileInput = File | { file: File; relativePath?: string };

export interface UploadActions {
  setPanelOpen(open: boolean): void;
  addFiles(files: Array<UploadFileInput>, options?: UploadOptions): void;
  openFilePicker(options?: UploadOptions & { directory?: boolean }): void;
  cancel(id: string): void;
  retry(id: string): void;
  remove(id: string): void;
  clearFinished(): void;
  resumeWithFile(id: string, file: File): void;
  discardInterrupted(id: string): void;
}

export interface UploadsContextValue extends UploadActions {
  items: UploadItem[];
  activeCount: number;
  panelOpen: boolean;
}

const UploadsContext = createContext<UploadsContextValue | null>(null);
const UploadActionsContext = createContext<UploadActions | null>(null);

const INVALIDATE_DEBOUNCE_MS = 600;
const FAILURE_TOAST_WINDOW_MS = 500;

/** Opens a native file dialog; resolves with the chosen files (empty when cancelled). */
function pickFiles(options: { multiple: boolean; directory?: boolean; accept?: string }, onPick: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = options.multiple;
  if (options.directory) input.webkitdirectory = true;
  else if (options.accept) input.accept = options.accept;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.style.position = 'fixed';
  input.style.left = '-10000px';
  input.style.opacity = '0';
  document.body.appendChild(input);
  const cleanup = () => input.remove();
  input.addEventListener(
    'change',
    () => {
      const files = Array.from(input.files ?? []);
      cleanup();
      if (files.length) onPick(files);
    },
    { once: true },
  );
  input.addEventListener('cancel', cleanup, { once: true });
  input.click();
}

/**
 * Global upload queue (mounted once inside the dashboard layout). Small files go through
 * `POST /upload`; files over 32 MiB use resumable multipart sessions that survive reloads.
 */
export function UploadProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const ws = useWorkspace();
  const { user } = useAuth();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [panelOpen, setPanelOpen] = useState(true);

  const wsRef = useRef({ projectId: ws.projectId, project: ws.activeProject, canUpload: ws.can('upload') });
  useEffect(() => {
    wsRef.current = { projectId: ws.projectId, project: ws.activeProject, canUpload: ws.can('upload') };
  }, [ws]);

  const [{ engine, setLive }] = useState<{ engine: UploadEngine; setLive: (live: { userId: string | null; panelOpen: boolean }) => void }>(() => {
    // Latest values needed by engine callbacks (kept outside React state).
    let live = { userId: null as string | null, panelOpen: true };
    const pendingProjects = new Set<string>();
    let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
    const failures: Array<{ name: string; message: string; requestId?: string }> = [];
    let failureTimer: ReturnType<typeof setTimeout> | null = null;

    const instance = createUploadEngine({
      publish: (next) => setItems(next),
      invalidate: (projectId) => {
        pendingProjects.add(projectId);
        if (invalidateTimer) return;
        invalidateTimer = setTimeout(() => {
          invalidateTimer = null;
          const ids = [...pendingProjects];
          pendingProjects.clear();
          for (const id of ids) {
            void queryClient.invalidateQueries({ queryKey: qk.assets.all(id) });
            void queryClient.invalidateQueries({ queryKey: qk.folders.all(id) });
          }
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['usage'] });
        }, INVALIDATE_DEBOUNCE_MS);
      },
      failure: (name, message, requestId) => {
        failures.push({ name, message, requestId });
        if (failureTimer) return;
        failureTimer = setTimeout(() => {
          failureTimer = null;
          const list = failures.splice(0);
          if (list.length === 1) {
            const f = list[0]!;
            toast.error(`Upload failed: ${f.name}`, { description: f.requestId ? `${f.message} · Request ID: ${f.requestId}` : f.message });
          } else if (list.length > 1) {
            toast.error(`${list.length} uploads failed`, { description: 'Open the uploads panel for the reason of each file.' });
          }
        }, FAILURE_TOAST_WINDOW_MS);
      },
      idle: ({ done, failed }) => {
        if (live.panelOpen || done === 0) return;
        toast.success(`${pluralize(done, 'file')} uploaded`, failed ? { description: `${pluralize(failed, 'upload')} failed` } : undefined);
      },
      userId: () => live.userId,
    });
    return {
      engine: instance,
      setLive: (next: { userId: string | null; panelOpen: boolean }) => {
        live = next;
      },
    };
  });

  const userId = user?.id ?? null;
  useEffect(() => {
    setLive({ userId, panelOpen });
  }, [setLive, userId, panelOpen]);

  useEffect(() => {
    engine.attach();
    return () => engine.detach();
  }, [engine]);

  // Resumable sessions left over from a previous page load (per user).
  useEffect(() => {
    if (!userId) return;
    engine.restore(userId);
  }, [engine, userId]);

  const activeCount = useMemo(() => items.filter(isActiveUpload).length, [items]);
  // Leaving is only harmful while bytes still have to reach the server.
  const hasActive = useMemo(
    () => items.some((i) => i.status === 'queued' || i.status === 'uploading' || (i.status === 'processing' && !i.asset)),
    [items],
  );

  useEffect(() => {
    if (!hasActive) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy browsers need returnValue set to show the prompt.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasActive]);

  /** Permission + project guard shared by addFiles / openFilePicker. */
  const guard = useCallback((): boolean => {
    const { projectId, project, canUpload } = wsRef.current;
    if (!projectId || !project) {
      toast.error('Select a project before uploading.');
      return false;
    }
    if (!canUpload) {
      toast.error('You cannot upload to this project', {
        description: `Your role in ${project.name} does not include the “upload” permission.`,
      });
      return false;
    }
    return true;
  }, []);

  const addFiles = useCallback(
    (files: Array<UploadFileInput>, options?: UploadOptions) => {
      if (!files.length || !guard()) return;
      const { projectId, project } = wsRef.current;
      if (!projectId || !project) return;
      const entries = files.map((entry) =>
        entry instanceof File
          ? { file: entry, relativePath: normalizeFolderPath(entry.webkitRelativePath || '') }
          : { file: entry.file, relativePath: normalizeFolderPath(entry.relativePath ?? (entry.file.webkitRelativePath || '')) },
      );
      const result = engine.enqueue(entries, { ...options, folder: normalizeFolderPath(options?.folder) }, { projectId, project });
      if (result.added + result.resumed + result.rejected.length > 0) setPanelOpen(true);
      if (result.resumed > 0) toast.info(`Resuming ${pluralize(result.resumed, 'interrupted upload')}`);
      if (result.rejected.length === 1) {
        const r = result.rejected[0]!;
        toast.error(`Can't upload ${r.name}`, { description: r.reason });
      } else if (result.rejected.length > 1) {
        toast.error(`${pluralize(result.rejected.length, 'file')} can't be uploaded`, { description: 'See the uploads panel for the reason of each file.' });
      }
      if (result.added + result.resumed + result.rejected.length === 0 && result.skipped > 0) {
        toast.info('Nothing to upload', { description: `Skipped ${pluralize(result.skipped, 'hidden or system file')}.` });
      }
    },
    [engine, guard],
  );

  const openFilePicker = useCallback(
    (options?: UploadOptions & { directory?: boolean }) => {
      if (!guard()) return;
      const { directory, ...uploadOptions } = options ?? {};
      pickFiles({ multiple: true, directory, accept: acceptAttribute(wsRef.current.project) }, (files) =>
        addFiles(
          files.map((file) => ({ file, relativePath: directory ? file.webkitRelativePath || '' : '' })),
          uploadOptions,
        ),
      );
    },
    [addFiles, guard],
  );

  const resumeWithFile = useCallback(
    (id: string, file: File) => {
      const result = engine.resumeWithFile(id, file);
      if (!result.ok) toast.error('That is not the same file', { description: result.reason });
    },
    [engine],
  );

  const retry = useCallback(
    (id: string) => {
      const outcome = engine.retry(id);
      if (outcome !== 'needs-file') return;
      // The original File object is gone (page reloaded): ask for it again.
      const item = engine.getItems().find((i) => i.id === id);
      toast.info(`Select “${item?.name ?? 'the file'}” again to upload it`);
      pickFiles({ multiple: false }, (files) => {
        if (files[0]) resumeWithFile(id, files[0]);
      });
    },
    [engine, resumeWithFile],
  );

  const discardInterrupted = useCallback(
    (id: string) => {
      engine.discardInterrupted(id).catch((err: unknown) => toastError(err, 'Could not discard the interrupted upload'));
    },
    [engine],
  );

  const actions = useMemo<UploadActions>(
    () => ({
      setPanelOpen,
      addFiles,
      openFilePicker,
      cancel: engine.cancel,
      retry,
      remove: engine.remove,
      clearFinished: engine.clearFinished,
      resumeWithFile,
      discardInterrupted,
    }),
    [addFiles, openFilePicker, engine, retry, resumeWithFile, discardInterrupted],
  );

  const value = useMemo<UploadsContextValue>(() => ({ ...actions, items, activeCount, panelOpen }), [actions, items, activeCount, panelOpen]);

  return (
    <UploadActionsContext.Provider value={actions}>
      <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
    </UploadActionsContext.Provider>
  );
}

/** Queue state + actions. Re-renders on every progress update; prefer `useUploadActions` for buttons. */
export function useUploads(): UploadsContextValue {
  const value = useContext(UploadsContext);
  if (!value) throw new Error('useUploads must be used inside <UploadProvider>');
  return value;
}

/** Stable upload actions only (does not re-render on progress). */
export function useUploadActions(): UploadActions {
  const value = useContext(UploadActionsContext);
  if (!value) throw new Error('useUploadActions must be used inside <UploadProvider>');
  return value;
}
