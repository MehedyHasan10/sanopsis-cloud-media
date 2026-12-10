'use client';

import { useMemo, useState } from 'react';
import { FolderInput, FolderPlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { FolderDto } from '@cloudmedia/shared';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { CreateFolderDialog, DeleteFolderDialog, MoveFolderDialog, RenameFolderDialog } from './folder-dialogs';
import { FolderTreeList, type FolderRowMenu } from './folder-tree-list';
import { buildFolderIndex, folderDescendantIds, useFolders } from './use-folders';

type DialogKind = 'create' | 'rename' | 'move' | 'delete';

/**
 * Folder navigation tree of a project (`GET /folders?projectId=`). With `manage`, every node has a
 * context menu (also on right-click and Shift+F10) to create, rename, move and delete folders.
 */
export function FolderTree({
  projectId,
  selectedFolderId,
  onSelect,
  manage,
  className,
  rootLabel = 'All assets',
}: {
  projectId: string;
  selectedFolderId: string | null;
  onSelect: (folder: FolderDto | null) => void;
  manage?: boolean;
  className?: string;
  /** Label of the root node (default "All assets"). */
  rootLabel?: string;
}) {
  const { can } = useWorkspace();
  const query = useFolders(projectId);
  const index = useMemo(() => buildFolderIndex(query.data ?? []), [query.data]);
  const canWrite = !!manage && can('assets:write');
  const canDelete = !!manage && can('assets:delete');

  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [target, setTarget] = useState<FolderDto | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);

  const openDialog = (kind: DialogKind, folder: FolderDto | null) => {
    setTarget(folder);
    setDialog(kind);
  };
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const renderActions =
    canWrite || canDelete
      ? (folder: FolderDto | null, menu: FolderRowMenu) => {
          if (!folder && !canWrite) return null;
          return (
            <DropdownMenu open={menu.open} onOpenChange={menu.onOpenChange}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  tabIndex={-1}
                  aria-label={folder ? `Actions for folder ${folder.name}` : 'Folder actions'}
                  className="shrink-0 opacity-100 group-hover:opacity-100 group-focus-visible:opacity-100 data-[state=open]:opacity-100 sm:opacity-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-48"
                onClick={(e) => e.stopPropagation()}
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  menu.focusRow();
                }}
              >
                {canWrite ? (
                  <DropdownMenuItem onSelect={() => openDialog('create', folder)}>
                    <FolderPlus aria-hidden /> {folder ? 'New subfolder' : 'New folder'}
                  </DropdownMenuItem>
                ) : null}
                {folder && canWrite ? (
                  <>
                    <DropdownMenuItem onSelect={() => openDialog('rename', folder)}>
                      <Pencil aria-hidden /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openDialog('move', folder)}>
                      <FolderInput aria-hidden /> Move
                    </DropdownMenuItem>
                  </>
                ) : null}
                {folder && canDelete ? (
                  <>
                    {canWrite ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuItem variant="destructive" onSelect={() => openDialog('delete', folder)}>
                      <Trash2 aria-hidden /> Delete
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        }
      : undefined;

  const onDeleted = () => {
    if (!target || !selectedFolderId) return;
    const affected = folderDescendantIds(index, target.id);
    affected.add(target.id);
    if (affected.has(selectedFolderId)) {
      const parent = target.parentId ? (index.byId.get(target.parentId) ?? null) : null;
      onSelect(parent);
    }
  };

  let body;
  if (query.isPending) {
    body = (
      <div className="space-y-1.5 p-1" aria-busy="true" aria-label="Loading folders">
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-7" style={{ width: `${92 - (i % 4) * 12}%`, marginLeft: `${(i % 3) * 12}px` }} />
        ))}
      </div>
    );
  } else if (query.isError) {
    body = <ErrorState compact error={query.error} title="Folders could not be loaded" onRetry={() => void query.refetch()} />;
  } else {
    body = (
      <>
        <FolderTreeList
          index={index}
          selectedId={selectedFolderId}
          onSelect={onSelect}
          rootLabel={rootLabel}
          revealId={revealId}
          version={query.dataUpdatedAt}
          renderActions={renderActions}
          ariaLabel="Folders"
        />
        {index.all.length === 0 ? (
          <div className="px-2 py-3 text-xs text-muted-foreground">
            <p>No folders yet.</p>
            {canWrite ? (
              <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => openDialog('create', null)}>
                <FolderPlus aria-hidden /> Create a folder
              </Button>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className={cn('min-w-0', className)}>
      {body}
      {manage ? (
        <>
          <CreateFolderDialog
            open={dialog === 'create'}
            onOpenChange={closeDialog}
            projectId={projectId}
            parentId={target?.id ?? null}
            onCreated={(folder) => setRevealId(folder.id)}
          />
          <RenameFolderDialog open={dialog === 'rename'} onOpenChange={closeDialog} folder={target} />
          <MoveFolderDialog open={dialog === 'move'} onOpenChange={closeDialog} folder={target} />
          <DeleteFolderDialog open={dialog === 'delete'} onOpenChange={closeDialog} folder={target} onDeleted={onDeleted} />
        </>
      ) : null}
    </div>
  );
}
