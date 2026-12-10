'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useMemo, useState, type FormEvent, type ReactNode, type SyntheticEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArchiveRestore,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderInput,
  Globe,
  Link2,
  MoreHorizontal,
  PanelRightOpen,
  Pencil,
  Sparkles,
  Star,
  StarOff,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AssetDto, FolderDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { FolderPickerDialog } from '@/components/folders/folder-dialogs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { copyAssetUrl, downloadAsset, invalidateAssets, useFavoriteMutation } from './media-data';

export type AssetActionKind =
  | 'open'
  | 'copyUrl'
  | 'download'
  | 'rename'
  | 'move'
  | 'copy'
  | 'publish'
  | 'unpublish'
  | 'trash'
  | 'restore'
  | 'purge'
  | 'favorite';

export interface AssetPermissions {
  write: boolean;
  remove: boolean;
  publish: boolean;
  transform: boolean;
  ai: boolean;
}

interface AssetActionsContextValue {
  run: (kind: AssetActionKind, asset: AssetDto) => void;
  perms: AssetPermissions;
}

const AssetActionsContext = createContext<AssetActionsContextValue | null>(null);

export function useAssetActions(): AssetActionsContextValue {
  const ctx = useContext(AssetActionsContext);
  if (!ctx) throw new Error('useAssetActions must be used inside <AssetActionsProvider>');
  return ctx;
}

type Transfer = { asset: AssetDto; mode: 'move' | 'copy' };
type Confirm = { asset: AssetDto; kind: 'trash' | 'purge' };

/** Hosts the per-asset actions (menu items, rename / move / copy / delete dialogs) for a library view. */
export function AssetActionsProvider({
  projectId,
  trashRetentionDays,
  onOpen,
  children,
}: {
  projectId: string;
  trashRetentionDays: number | null;
  onOpen: (asset: AssetDto) => void;
  children: ReactNode;
}) {
  const { can } = useWorkspace();
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState<AssetDto | null>(null);
  // Payloads outlive the open flags so titles stay intact during the close animation.
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const perms: AssetPermissions = useMemo(
    () => ({
      write: can('assets:write'),
      remove: can('assets:delete'),
      publish: can('assets:publish'),
      transform: can('transform'),
      ai: can('ai:use'),
    }),
    [can],
  );

  const refresh = useCallback(
    (asset: AssetDto, folders = false) => invalidateAssets(qc, projectId, { ids: [asset.id], folders }),
    [qc, projectId],
  );

  const favorite = useFavoriteMutation(projectId);

  const restore = useMutation({
    mutationFn: (asset: AssetDto) => api.post<AssetDto>(`/assets/${asset.id}/restore`),
    onSuccess: (_r, asset) => toast.success(`Restored ${asset.filename}`),
    onError: (err) => toastError(err),
    onSettled: (_r, _e, asset) => refresh(asset, true),
  });

  const access = useMutation({
    mutationFn: ({ asset, publish }: { asset: AssetDto; publish: boolean }) =>
      api.post<AssetDto>(`/assets/${asset.id}/${publish ? 'publish' : 'unpublish'}`),
    onSuccess: (_r, { publish }) =>
      toast.success(publish ? 'Published — the asset is now publicly delivered' : 'Unpublished — public delivery stopped and caches purged'),
    onError: (err) => toastError(err),
    onSettled: (_r, _e, { asset }) => refresh(asset),
  });

  const { mutate: restoreMutate } = restore;
  const { mutate: accessMutate } = access;
  const { mutate: favoriteMutate } = favorite;

  const run = useCallback(
    (kind: AssetActionKind, asset: AssetDto) => {
      switch (kind) {
        case 'open':
          onOpen(asset);
          break;
        case 'copyUrl':
          void copyAssetUrl(asset);
          break;
        case 'download':
          void downloadAsset(asset);
          break;
        case 'rename':
          setRenaming(asset);
          break;
        case 'move':
        case 'copy':
          setTransfer({ asset, mode: kind });
          setTransferOpen(true);
          break;
        case 'publish':
        case 'unpublish':
          accessMutate({ asset, publish: kind === 'publish' });
          break;
        case 'trash':
        case 'purge':
          setConfirm({ asset, kind });
          setConfirmOpen(true);
          break;
        case 'restore':
          restoreMutate(asset);
          break;
        case 'favorite':
          favoriteMutate({ id: asset.id, favorite: !asset.favorite });
          break;
      }
    },
    [accessMutate, favoriteMutate, onOpen, restoreMutate],
  );

  const value = useMemo(() => ({ run, perms }), [run, perms]);

  const renameAsset = async (asset: AssetDto, filename: string) => {
    try {
      await api.patch<AssetDto>(`/assets/${asset.id}`, { filename });
      toast.success('Renamed', { description: filename });
      setRenaming(null);
    } catch (err) {
      toastError(err);
    } finally {
      refresh(asset);
    }
  };

  // FolderPickerDialog toasts a thrown error and stays open; it closes itself once this resolves.
  const confirmTransfer = async (folder: FolderDto | null) => {
    if (!transfer) return;
    const { asset, mode } = transfer;
    const where = folder ? folder.path : 'Home';
    try {
      if (mode === 'move') {
        await api.patch<AssetDto>(`/assets/${asset.id}`, { folderId: folder?.id ?? null });
        toast.success(`Moved to ${where}`, { description: asset.filename });
      } else {
        const copy = await api.post<AssetDto>(`/assets/${asset.id}/copy`, { folderId: folder?.id ?? null });
        toast.success(`Copied to ${where}`, { description: copy.publicId });
      }
    } finally {
      refresh(asset, true);
    }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    const { asset, kind } = confirm;
    try {
      if (kind === 'trash') {
        await api.delete(`/assets/${asset.id}`);
        toast.success('Moved to the recycle bin', {
          description: asset.filename,
          action: { label: 'Undo', onClick: () => restoreMutate(asset) },
        });
      } else {
        await api.delete(`/assets/${asset.id}`, { query: { permanent: true } });
        toast.success('Deleted permanently', { description: asset.filename });
      }
    } catch (err) {
      toastError(err);
      throw err;
    } finally {
      refresh(asset, true);
    }
  };

  const retention = trashRetentionDays && trashRetentionDays > 0 ? pluralize(trashRetentionDays, 'day') : null;

  return (
    <AssetActionsContext.Provider value={value}>
      {children}

      <RenameDialog
        key={renaming?.id ?? 'none'}
        asset={renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
        onSubmit={renameAsset}
      />

      <FolderPickerDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        projectId={projectId}
        title={transfer?.mode === 'copy' ? `Copy “${transfer.asset.filename}”` : `Move “${transfer?.asset.filename ?? ''}”`}
        description={
          transfer?.mode === 'copy'
            ? 'A new asset with its own public ID is created in the selected folder.'
            : 'The public ID is re-rooted under the selected folder; delivery URLs that include the folder change.'
        }
        confirmLabel={transfer?.mode === 'copy' ? 'Copy here' : 'Move here'}
        currentFolderId={transfer?.mode === 'move' ? transfer.asset.folderId : undefined}
        initialFolderId={transfer?.asset.folderId ?? null}
        onConfirm={confirmTransfer}
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={confirm?.kind === 'purge' ? `Delete “${confirm.asset.filename}” permanently?` : `Move “${confirm?.asset.filename ?? ''}” to the recycle bin?`}
        description={
          confirm?.kind === 'purge'
            ? 'The original file, its versions and every generated derivative are removed. This cannot be undone.'
            : retention
              ? `You can restore it from the recycle bin for ${retention}; after that it is deleted permanently.`
              : 'You can restore it from the recycle bin until it is purged.'
        }
        confirmLabel={confirm?.kind === 'purge' ? 'Delete permanently' : 'Move to recycle bin'}
        onConfirm={runConfirmed}
      />
    </AssetActionsContext.Provider>
  );
}

// -------------------------------------------------------------------------------------------------
// Rename
// -------------------------------------------------------------------------------------------------

function validateFilename(value: string): string | null {
  const name = value.trim();
  if (!name) return 'Enter a file name';
  if (name.length > 255) return 'Use at most 255 characters';
  if (/[\u0000-\u001f\u007f/\\]/.test(name)) return 'Slashes and control characters are not allowed';
  return null;
}

function RenameDialog({
  asset,
  onOpenChange,
  onSubmit,
}: {
  asset: AssetDto | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (asset: AssetDto, filename: string) => Promise<void>;
}) {
  const [value, setValue] = useState(asset?.filename ?? '');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = validateFilename(value);
  const unchanged = asset !== null && value.trim() === asset.filename;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!asset || error || unchanged) return;
    setBusy(true);
    try {
      await onSubmit(asset, value.trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={asset !== null} onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Rename asset</DialogTitle>
            <DialogDescription>Changes the display and download file name. The public ID and delivery URLs stay the same.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="rename-filename">File name</Label>
            <Input
              id="rename-filename"
              autoFocus
              value={value}
              maxLength={255}
              aria-invalid={touched && !!error}
              aria-describedby={touched && error ? 'rename-filename-error' : undefined}
              onChange={(e) => {
                setValue(e.target.value);
                setTouched(true);
              }}
              onFocus={(e) => {
                const dot = e.currentTarget.value.lastIndexOf('.');
                if (dot > 0) e.currentTarget.setSelectionRange(0, dot);
              }}
            />
            {touched && error ? (
              <p id="rename-filename-error" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!!error || unchanged}>
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Per-asset dropdown menu
// -------------------------------------------------------------------------------------------------

export function AssetMenu({
  asset,
  inTrash,
  align = 'end',
  triggerClassName,
}: {
  asset: AssetDto;
  inTrash: boolean;
  align?: 'start' | 'end';
  triggerClassName?: string;
}) {
  const { run, perms } = useAssetActions();
  const isImage = asset.category === 'IMAGE';
  const stop = (e: SyntheticEvent) => e.stopPropagation();

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`Actions for ${asset.filename}`}
          className={triggerClassName}
          onClick={stop}
          onDoubleClick={stop}
          onKeyDown={stop}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-56" onClick={stop} onDoubleClick={stop} onKeyDown={stop}>
        <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{asset.filename}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => run('open', asset)}>
          <PanelRightOpen /> Open details
        </DropdownMenuItem>
        {inTrash ? (
          perms.remove ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => run('restore', asset)}>
                <ArchiveRestore /> Restore
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => run('purge', asset)}>
                <Trash2 /> Delete permanently
              </DropdownMenuItem>
            </>
          ) : null
        ) : (
          <>
            <DropdownMenuItem onSelect={() => run('copyUrl', asset)}>
              <Link2 /> {asset.url ? 'Copy URL' : 'Copy signed URL'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run('download', asset)}>
              <Download /> Download
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run('favorite', asset)}>
              {asset.favorite ? <StarOff /> : <Star />} {asset.favorite ? 'Remove from favorites' : 'Add to favorites'}
            </DropdownMenuItem>
            {isImage && (perms.transform || perms.ai) ? <DropdownMenuSeparator /> : null}
            {isImage && perms.transform ? (
              <DropdownMenuItem asChild>
                <Link href={`/studio?asset=${encodeURIComponent(asset.id)}`}>
                  <WandSparkles /> Open in Transformation Studio
                </Link>
              </DropdownMenuItem>
            ) : null}
            {isImage && perms.ai ? (
              <DropdownMenuItem asChild>
                <Link href={`/ai?asset=${encodeURIComponent(asset.id)}`}>
                  <Sparkles /> AI tools
                </Link>
              </DropdownMenuItem>
            ) : null}
            {perms.write ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => run('rename', asset)}>
                  <Pencil /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => run('move', asset)}>
                  <FolderInput /> Move to…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => run('copy', asset)}>
                  <Copy /> Copy to…
                </DropdownMenuItem>
              </>
            ) : null}
            {perms.publish ? (
              <>
                <DropdownMenuSeparator />
                {asset.access === 'PUBLIC' ? (
                  <DropdownMenuItem onSelect={() => run('unpublish', asset)}>
                    <EyeOff /> Unpublish
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => run('publish', asset)}>
                    {asset.access === 'PRIVATE' ? <Globe /> : <Eye />} Publish
                  </DropdownMenuItem>
                )}
              </>
            ) : null}
            {perms.remove ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => run('trash', asset)}>
                  <Trash2 /> Move to recycle bin
                </DropdownMenuItem>
              </>
            ) : null}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
