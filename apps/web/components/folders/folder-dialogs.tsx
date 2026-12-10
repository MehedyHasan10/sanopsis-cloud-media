'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderPlus } from 'lucide-react';
import { toast } from 'sonner';
import type { FolderDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { FolderTreeList } from './folder-tree-list';
import { FOLDER_NAME_MAX_LENGTH, buildFolderIndex, folderDescendantIds, invalidateFolderData, useFolders, validateFolderName } from './use-folders';

// CONTRACT-EXTENSION: DELETE /folders/:id → { trashedAssets: number } (assets moved to the recycle bin).
interface DeleteFolderResult {
  trashedAssets?: number;
}

// -------------------------------------------------------------------------------------------------
// Name form (create / rename)
// -------------------------------------------------------------------------------------------------

function FolderNameField({
  value,
  onChange,
  error,
  showError,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  showError: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-name`}>Name</Label>
      <Input
        id={`${id}-name`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-invalid={showError && !!error}
        aria-describedby={`${id}-hint`}
        placeholder="e.g. campaigns"
      />
      {showError && error ? (
        <p id={`${id}-hint`} className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          Up to {FOLDER_NAME_MAX_LENGTH} characters: letters, numbers, spaces, dots, dashes and underscores. The folder path becomes part of the public ID of
          the assets inside.
        </p>
      )}
    </div>
  );
}

function CreateFolderForm({
  onOpenChange,
  projectId,
  parentId,
  onCreated,
}: {
  onOpenChange: (open: boolean) => void;
  projectId: string;
  parentId: string | null;
  onCreated?: (folder: FolderDto) => void;
}) {
  const queryClient = useQueryClient();
  const folders = useFolders(projectId);
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const parent = parentId ? (folders.data?.find((f) => f.id === parentId) ?? null) : null;
  const siblings = useMemo(() => (folders.data ?? []).filter((f) => (f.parentId ?? null) === parentId), [folders.data, parentId]);
  const error = validateFolderName(name, siblings);

  const mutation = useMutation({
    mutationFn: () => api.post<FolderDto>('/folders', { projectId, name: name.trim(), ...(parentId ? { parentId } : {}) }, { projectId }),
    onSuccess: (folder) => {
      toast.success(`Folder “${folder.name}” created`, { description: folder.path });
      // Make the new folder selectable immediately; the refetch below brings exact counts.
      queryClient.setQueryData<FolderDto[]>(qk.folders.list(projectId), (old) => (old && !old.some((f) => f.id === folder.id) ? [...old, folder] : old));
      invalidateFolderData(queryClient, projectId);
      onCreated?.(folder);
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (error || mutation.isPending) return;
    mutation.mutate();
  };

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{parentId ? 'New subfolder' : 'New folder'}</DialogTitle>
        <DialogDescription>
          Location: <span className="font-medium text-foreground">{parent ? parent.path : parentId ? '…' : 'Home'}</span>
        </DialogDescription>
      </DialogHeader>
      <FolderNameField value={name} onChange={setName} error={error} showError={submitted || name.length > 0} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          Create folder
        </Button>
      </DialogFooter>
    </form>
  );
}

/** `POST /folders {projectId, name, parentId?}` */
export function CreateFolderDialog({
  open,
  onOpenChange,
  projectId,
  parentId = null,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  parentId?: string | null;
  onCreated?: (folder: FolderDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* DialogContent unmounts when closed, so the form starts fresh on every open. */}
        <CreateFolderForm onOpenChange={onOpenChange} projectId={projectId} parentId={parentId ?? null} onCreated={onCreated} />
      </DialogContent>
    </Dialog>
  );
}

function RenameFolderForm({ folder, onOpenChange }: { folder: FolderDto; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { projectId } = useWorkspace();
  const folders = useFolders(projectId);
  const [name, setName] = useState(folder.name);
  const [submitted, setSubmitted] = useState(false);
  const siblings = useMemo(
    () => (folders.data ?? []).filter((f) => (f.parentId ?? null) === (folder.parentId ?? null)),
    [folders.data, folder.parentId],
  );
  const error = validateFolderName(name, siblings, folder.id);

  const mutation = useMutation({
    mutationFn: () => api.patch<FolderDto>(`/folders/${folder.id}`, { name: name.trim() }, { projectId }),
    onSuccess: (updated) => {
      toast.success(`Renamed to “${updated?.name ?? name.trim()}”`, { description: updated?.path });
      invalidateFolderData(queryClient, projectId);
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (error || mutation.isPending) return;
    if (name.trim() === folder.name) {
      onOpenChange(false);
      return;
    }
    mutation.mutate();
  };

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Rename folder</DialogTitle>
        <DialogDescription>
          Renaming <span className="font-medium text-foreground">{folder.path}</span> updates the paths of its subfolders and the public IDs (and delivery
          URLs) of the assets inside.
        </DialogDescription>
      </DialogHeader>
      <FolderNameField value={name} onChange={setName} error={error} showError={submitted || name !== folder.name} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          Rename
        </Button>
      </DialogFooter>
    </form>
  );
}

/** `PATCH /folders/:id {name}` */
export function RenameFolderDialog({ open, onOpenChange, folder }: { open: boolean; onOpenChange: (open: boolean) => void; folder: FolderDto | null }) {
  return (
    <Dialog open={open && !!folder} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{folder ? <RenameFolderForm key={folder.id} folder={folder} onOpenChange={onOpenChange} /> : null}</DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Folder picker (move folders, move/copy assets)
// -------------------------------------------------------------------------------------------------

interface FolderPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  title: string;
  description?: string;
  confirmLabel: string;
  /** Hidden together with its descendants (a folder cannot move into itself). */
  excludeFolderId?: string;
  /** Current location (null = root); marked in the tree and confirming it is disabled. */
  currentFolderId?: string | null;
  /** Initially selected destination (default: root). */
  initialFolderId?: string | null;
  /**
   * Called with the chosen folder (null = root). The dialog stays open while it runs and closes when
   * it resolves; a thrown error is toasted and keeps the dialog open.
   */
  onConfirm: (folder: FolderDto | null) => Promise<void> | void;
}

function FolderPickerBody({
  projectId,
  title,
  description,
  confirmLabel,
  excludeFolderId,
  currentFolderId,
  initialFolderId,
  onConfirm,
  onOpenChange,
  onDone,
  busy,
  setBusy,
}: Omit<FolderPickerProps, 'open'> & { onDone: () => void; busy: boolean; setBusy: (busy: boolean) => void }) {
  const { can } = useWorkspace();
  const query = useFolders(projectId);
  const index = useMemo(() => buildFolderIndex(query.data ?? []), [query.data]);
  const excludeIds = useMemo(() => {
    if (!excludeFolderId) return undefined;
    const ids = folderDescendantIds(index, excludeFolderId);
    ids.add(excludeFolderId);
    return ids;
  }, [index, excludeFolderId]);
  const [selectedId, setSelectedId] = useState<string | null>(initialFolderId ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const selected = selectedId && !excludeIds?.has(selectedId) ? (index.byId.get(selectedId) ?? null) : null;
  const unchanged = currentFolderId !== undefined && (selected?.id ?? null) === (currentFolderId ?? null);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm(selected);
      onDone();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      <div className="max-h-[min(50dvh,22rem)] min-h-40 overflow-y-auto rounded-md border p-1">
        {query.isPending ? (
          <div className="space-y-1.5 p-1">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-7" style={{ width: `${90 - (i % 3) * 15}%` }} />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorState compact error={query.error} title="Folders could not be loaded" onRetry={() => void query.refetch()} className="m-1" />
        ) : (
          <FolderTreeList
            index={index}
            selectedId={selected?.id ?? null}
            onSelect={(folder) => setSelectedId(folder?.id ?? null)}
            rootLabel="Home"
            excludeIds={excludeIds}
            currentId={currentFolderId}
            version={query.dataUpdatedAt}
            ariaLabel="Destination folder"
          />
        )}
      </div>
      <p className="truncate text-sm text-muted-foreground">
        Destination: <span className="font-medium text-foreground">{selected ? selected.path : 'Home'}</span>
      </p>
      <DialogFooter className="sm:justify-between">
        {can('assets:write') ? (
          <Button type="button" variant="ghost" onClick={() => setCreateOpen(true)} disabled={busy || query.isError}>
            <FolderPlus aria-hidden /> New folder
          </Button>
        ) : (
          <span className="hidden sm:block" />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm} loading={busy} disabled={unchanged} title={unchanged ? 'Already in this folder' : undefined}>
            {confirmLabel}
          </Button>
        </div>
      </DialogFooter>
      <CreateFolderDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        projectId={projectId}
        parentId={selected?.id ?? null}
        onCreated={(folder) => setSelectedId(folder.id)}
      />
    </>
  );
}

/** Tree picker for a destination folder (root allowed). */
export function FolderPickerDialog({ open, onOpenChange, ...props }: FolderPickerProps) {
  const [busy, setBusy] = useState(false);
  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <FolderPickerBody {...props} onOpenChange={handleOpenChange} onDone={() => onOpenChange(false)} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}

/** Moves a folder (and its subtree) under another folder or the root: `PATCH /folders/:id {parentId}`. */
export function MoveFolderDialog({ open, onOpenChange, folder }: { open: boolean; onOpenChange: (open: boolean) => void; folder: FolderDto | null }) {
  const queryClient = useQueryClient();
  const { projectId } = useWorkspace();
  return (
    <FolderPickerDialog
      open={open && !!folder && !!projectId}
      onOpenChange={onOpenChange}
      projectId={projectId ?? ''}
      title={folder ? `Move “${folder.name}”` : 'Move folder'}
      description="The folder moves with its subfolders and assets. Public IDs and delivery URLs that include the folder path change."
      confirmLabel="Move here"
      excludeFolderId={folder?.id}
      currentFolderId={folder?.parentId ?? null}
      initialFolderId={folder?.parentId ?? null}
      onConfirm={async (target) => {
        if (!folder) return;
        const updated = await api.patch<FolderDto | undefined>(`/folders/${folder.id}`, { parentId: target?.id ?? null }, { projectId });
        const path = updated?.path ?? (target ? `${target.path}/${folder.name}` : folder.name);
        toast.success(`Moved “${folder.name}”`, { description: `New path: ${path}` });
        invalidateFolderData(queryClient, projectId);
      }}
    />
  );
}

/** Deletes a folder tree; its assets move to the recycle bin. `DELETE /folders/:id` */
export function DeleteFolderDialog({
  open,
  onOpenChange,
  folder,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: FolderDto | null;
  onDeleted?: () => void;
}) {
  const queryClient = useQueryClient();
  const { projectId, activeProject } = useWorkspace();
  const folders = useFolders(projectId, { enabled: open });
  const stats = useMemo(() => {
    if (!folder) return null;
    if (!folders.data) return { subfolders: folder.childCount, assets: folder.assetCount, exact: false };
    const index = buildFolderIndex(folders.data);
    const ids = folderDescendantIds(index, folder.id);
    let assets = index.byId.get(folder.id)?.assetCount ?? folder.assetCount;
    for (const id of ids) assets += index.byId.get(id)?.assetCount ?? 0;
    return { subfolders: ids.size, assets, exact: true };
  }, [folder, folders.data]);

  const retention = activeProject?.trashRetentionDays;
  let description = 'This folder is empty.';
  if (stats && (stats.assets > 0 || stats.subfolders > 0)) {
    const parts: string[] = [];
    if (stats.subfolders > 0) parts.push(`${stats.exact ? '' : 'at least '}${pluralize(stats.subfolders, 'subfolder')} will be deleted too`);
    if (stats.assets > 0) {
      parts.push(
        `${stats.exact ? '' : 'at least '}${pluralize(stats.assets, 'asset')} will move to the recycle bin${
          retention ? `, where ${stats.assets === 1 ? 'it' : 'they'} can be restored for ${pluralize(retention, 'day')}` : ''
        }`,
      );
    }
    description = `${parts.join('; ')}.`;
    description = description.charAt(0).toUpperCase() + description.slice(1);
  }

  return (
    <ConfirmDialog
      open={open && !!folder}
      onOpenChange={onOpenChange}
      title={folder ? `Delete “${folder.name}”?` : 'Delete folder?'}
      description={description}
      confirmLabel="Delete folder"
      destructive
      onConfirm={async () => {
        if (!folder) return;
        try {
          const result = await api.delete<DeleteFolderResult | undefined>(`/folders/${folder.id}`, { projectId });
          const trashed = result?.trashedAssets;
          toast.success(`Folder “${folder.name}” deleted`, {
            description: trashed ? `${pluralize(trashed, 'asset')} moved to the recycle bin` : undefined,
          });
          invalidateFolderData(queryClient, projectId);
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          onDeleted?.();
        } catch (err) {
          toastError(err);
          throw err;
        }
      }}
    />
  );
}
