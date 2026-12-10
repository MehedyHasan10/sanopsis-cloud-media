'use client';

import { Fragment, useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  CalendarDays,
  ExternalLink,
  Files,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree as FolderTreeIcon,
  Images,
  Layers,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { FolderDto, ProjectDto } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { StatCard } from '@/components/common/stat-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { UploadButton, UploadDropzone } from '@/components/uploads/upload-dropzone';
import { formatDate, formatNumber, formatRelative, pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { CreateFolderDialog, DeleteFolderDialog, MoveFolderDialog, RenameFolderDialog } from './folder-dialogs';
import { FolderTree } from './folder-tree';
import { buildFolderIndex, folderAncestors, folderDescendantIds, useFolders, type FolderIndex } from './use-folders';

type DialogKind = 'create' | 'rename' | 'move' | 'delete';

interface Permissions {
  canWrite: boolean;
  canDelete: boolean;
  canUpload: boolean;
}

function mediaHref(folder: FolderDto | null): string {
  return folder ? `/media?folder=${encodeURIComponent(folder.id)}` : '/media';
}

/** Folder management page: tree on the left, details of the selected folder on the right. */
export function FoldersView() {
  return <RequireProject permission="assets:read">{({ projectId, project }) => <FoldersManager projectId={projectId} project={project} />}</RequireProject>;
}

function FoldersManager({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { can } = useWorkspace();
  const perms: Permissions = { canWrite: can('assets:write'), canDelete: can('assets:delete'), canUpload: can('upload') };

  const query = useFolders(projectId);
  const index = useMemo(() => buildFolderIndex(query.data ?? []), [query.data]);
  const selectedParam = searchParams.get('folder');
  const selected = selectedParam ? (index.byId.get(selectedParam) ?? null) : null;
  const missing = !!selectedParam && query.isSuccess && !selected;

  const [sheetOpen, setSheetOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [target, setTarget] = useState<FolderDto | null>(null);

  const select = useCallback(
    (folder: FolderDto | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (folder) params.set('folder', folder.id);
      else params.delete('folder');
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      setSheetOpen(false);
    },
    [router, pathname, searchParams],
  );

  const openDialog = (kind: DialogKind, folder: FolderDto | null) => {
    setTarget(folder);
    setDialog(kind);
  };
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const onDeleted = () => {
    if (!target || !selected) return;
    const affected = folderDescendantIds(index, target.id);
    affected.add(target.id);
    if (affected.has(selected.id)) select(target.parentId ? (index.byId.get(target.parentId) ?? null) : null);
  };

  const hasFolders = index.all.length > 0;

  let content;
  if (query.isPending) {
    content = <LoadingLayout />;
  } else if (query.isError) {
    content = <ErrorState error={query.error} title="Folders could not be loaded" onRetry={() => void query.refetch()} />;
  } else if (!hasFolders) {
    content = (
      <UploadDropzone disabled={!perms.canUpload} className="rounded-lg">
        <EmptyState
          icon={FolderOpen}
          title="No folders yet"
          description="Create folders to organize your assets, or upload a folder from your computer — its structure is recreated automatically. You can also drop files or folders here."
          action={
            <>
              {perms.canWrite ? (
                <Button onClick={() => openDialog('create', null)}>
                  <FolderPlus aria-hidden /> Create folder
                </Button>
              ) : null}
              <UploadButton variant="outline" />
            </>
          }
        />
      </UploadDropzone>
    );
  } else {
    content = (
      <div className="grid gap-6 lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]">
        <aside className="hidden lg:block" aria-label="Folder tree">
          <div className="sticky top-4 max-h-[calc(100dvh-8rem)] overflow-y-auto rounded-xl border bg-card p-2 shadow-sm">
            <FolderTree projectId={projectId} selectedFolderId={selected?.id ?? null} onSelect={select} manage rootLabel="Home" />
          </div>
        </aside>
        <UploadDropzone folder={selected?.path} disabled={!perms.canUpload} className="min-w-0 rounded-xl">
          {missing ? (
            <Alert variant="warning">
              <AlertTriangle aria-hidden />
              <AlertTitle>Folder not found</AlertTitle>
              <AlertDescription>
                <p>
                  This folder does not exist in {project.name}. It may have been deleted or you switched to another project or environment.
                </p>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => select(null)}>
                  Go to Home
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <FolderDetails folder={selected} index={index} project={project} perms={perms} onSelect={select} onAction={openDialog} />
          )}
        </UploadDropzone>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Folders"
        description="Organize assets into nested folders. A folder's path is part of the public ID and delivery URL of every asset inside it."
        actions={
          <>
            {hasFolders ? (
              <Button variant="outline" className="lg:hidden" onClick={() => setSheetOpen(true)}>
                <FolderTreeIcon aria-hidden /> Browse folders
              </Button>
            ) : null}
            {perms.canWrite && hasFolders ? (
              <Button variant="outline" onClick={() => openDialog('create', selected)}>
                <FolderPlus aria-hidden /> {selected ? 'New subfolder' : 'New folder'}
              </Button>
            ) : null}
            {hasFolders ? <UploadButton folder={selected?.path} /> : null}
          </>
        }
      />

      {content}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="left" className="w-[85vw] gap-0 sm:max-w-sm">
          <SheetHeader>
            <SheetTitle>Folders</SheetTitle>
            <SheetDescription>Select a folder to see its details.</SheetDescription>
          </SheetHeader>
          <div className="px-2 pb-4">
            <FolderTree projectId={projectId} selectedFolderId={selected?.id ?? null} onSelect={select} manage rootLabel="Home" />
          </div>
        </SheetContent>
      </Sheet>

      <CreateFolderDialog
        open={dialog === 'create'}
        onOpenChange={closeDialog}
        projectId={projectId}
        parentId={target?.id ?? null}
        onCreated={(folder) => select(folder)}
      />
      <RenameFolderDialog open={dialog === 'rename'} onOpenChange={closeDialog} folder={target} />
      <MoveFolderDialog open={dialog === 'move'} onOpenChange={closeDialog} folder={target} />
      <DeleteFolderDialog open={dialog === 'delete'} onOpenChange={closeDialog} folder={target} onDeleted={onDeleted} />
    </>
  );
}

function LoadingLayout() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]" aria-busy="true" aria-label="Loading folders">
      <div className="hidden space-y-1.5 rounded-xl border p-3 lg:block">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-7" style={{ width: `${92 - (i % 4) * 12}%`, marginLeft: `${(i % 3) * 12}px` }} />
        ))}
      </div>
      <div className="space-y-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  );
}

function FolderActionsMenu({
  folder,
  perms,
  onAction,
  onOpen,
  triggerLabel,
  triggerClassName,
}: {
  folder: FolderDto;
  perms: Permissions;
  onAction: (kind: DialogKind, folder: FolderDto | null) => void;
  onOpen?: () => void;
  triggerLabel: string;
  triggerClassName?: string;
}) {
  if (!perms.canWrite && !perms.canDelete && !onOpen) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={triggerLabel} className={triggerClassName}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {onOpen ? (
          <DropdownMenuItem onSelect={onOpen}>
            <FolderOpen aria-hidden /> Open
          </DropdownMenuItem>
        ) : null}
        {onOpen ? (
          <DropdownMenuItem asChild>
            <Link href={mediaHref(folder)}>
              <Images aria-hidden /> Open in Media Library
            </Link>
          </DropdownMenuItem>
        ) : null}
        {perms.canWrite ? (
          <>
            {onOpen ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onSelect={() => onAction('create', folder)}>
              <FolderPlus aria-hidden /> New subfolder
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('rename', folder)}>
              <Pencil aria-hidden /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction('move', folder)}>
              <FolderInput aria-hidden /> Move
            </DropdownMenuItem>
          </>
        ) : null}
        {perms.canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete', folder)}>
              <Trash2 aria-hidden /> Delete
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FolderDetails({
  folder,
  index,
  project,
  perms,
  onSelect,
  onAction,
}: {
  folder: FolderDto | null;
  index: FolderIndex;
  project: ProjectDto;
  perms: Permissions;
  onSelect: (folder: FolderDto | null) => void;
  onAction: (kind: DialogKind, folder: FolderDto | null) => void;
}) {
  const ancestors = folder ? folderAncestors(index, folder.id) : [];
  const children = index.children.get(folder?.id ?? null) ?? [];

  const stats = useMemo(() => {
    if (!folder) {
      let assets = 0;
      let depth = 0;
      for (const f of index.all) {
        assets += f.assetCount;
        depth = Math.max(depth, f.path.split('/').length);
      }
      return { assets, depth, descendants: index.all.length };
    }
    const ids = folderDescendantIds(index, folder.id);
    let assets = folder.assetCount;
    for (const id of ids) assets += index.byId.get(id)?.assetCount ?? 0;
    return { assets, depth: 0, descendants: ids.size };
  }, [folder, index]);

  return (
    <div className="space-y-6">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            {folder ? (
              <BreadcrumbLink asChild>
                <button type="button" onClick={() => onSelect(null)}>
                  Home
                </button>
              </BreadcrumbLink>
            ) : (
              <BreadcrumbPage>Home</BreadcrumbPage>
            )}
          </BreadcrumbItem>
          {ancestors.map((ancestor) => (
            <Fragment key={ancestor.id}>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <button type="button" className="max-w-[12rem] truncate" onClick={() => onSelect(ancestor)}>
                    {ancestor.name}
                  </button>
                </BreadcrumbLink>
              </BreadcrumbItem>
            </Fragment>
          ))}
          {folder ? (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="max-w-[16rem] truncate">{folder.name}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          ) : null}
        </BreadcrumbList>
      </Breadcrumb>

      <Card className="gap-0 p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <FolderOpen className="size-5" aria-hidden />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="truncate text-lg font-semibold tracking-tight">{folder ? folder.name : 'Home'}</h2>
              {folder ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground" title={folder.path}>
                    {folder.path}
                  </code>
                  <CopyButton value={folder.path} variant="ghost" size="icon-xs" toastMessage="Folder path copied" />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Root of {project.name}. Assets uploaded here have no folder prefix in their public ID.</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={mediaHref(folder)}>
                <ExternalLink aria-hidden /> Open in Media Library
              </Link>
            </Button>
            <UploadButton folder={folder?.path} variant="outline" label={folder ? 'Upload here' : 'Upload'} />
            {perms.canWrite ? (
              <Button variant="outline" onClick={() => onAction('create', folder)}>
                <FolderPlus aria-hidden /> {folder ? 'New subfolder' : 'New folder'}
              </Button>
            ) : null}
            {folder ? <FolderActionsMenu folder={folder} perms={perms} onAction={onAction} triggerLabel={`More actions for ${folder.name}`} /> : null}
          </div>
        </div>
      </Card>

      {folder ? (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard label="Assets" value={formatNumber(folder.assetCount)} hint="Directly in this folder" icon={Files} />
          <StatCard label="Subfolders" value={formatNumber(folder.childCount)} hint={`${pluralize(stats.descendants, 'folder')} in total below`} icon={Folder} />
          <StatCard label="Including subfolders" value={formatNumber(stats.assets)} hint="Assets in this folder tree" icon={Layers} />
          <StatCard label="Created" value={formatDate(folder.createdAt)} hint={formatRelative(folder.createdAt)} icon={CalendarDays} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard label="Folders" value={formatNumber(stats.descendants)} hint="In this project" icon={Folder} />
          <StatCard label="Top-level folders" value={formatNumber(children.length)} hint="Directly under Home" icon={FolderOpen} />
          <StatCard label="Assets in folders" value={formatNumber(stats.assets)} hint="Excluding assets at Home" icon={Files} />
          <StatCard label="Deepest nesting" value={pluralize(stats.depth, 'level')} hint="Maximum folder depth" icon={Layers} />
        </div>
      )}

      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex items-center justify-between gap-2 border-b px-5 py-3">
          <h3 className="font-semibold">{folder ? 'Subfolders' : 'Top-level folders'}</h3>
          <span className="text-sm text-muted-foreground tabular-nums">{formatNumber(children.length)}</span>
        </div>
        {children.length === 0 ? (
          <EmptyState
            className="m-4 py-8"
            icon={Folder}
            title="No subfolders"
            description={folder ? `“${folder.name}” has no subfolders.` : 'There are no top-level folders.'}
            action={
              perms.canWrite ? (
                <Button size="sm" variant="outline" onClick={() => onAction('create', folder)}>
                  <FolderPlus aria-hidden /> New subfolder
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-5">Name</TableHead>
                <TableHead className="text-right">Assets</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Subfolders</TableHead>
                <TableHead className="hidden md:table-cell">Created</TableHead>
                <TableHead className="w-12 pr-3">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {children.map((child) => (
                <TableRow key={child.id}>
                  <TableCell className="w-full max-w-0 pl-5">
                    <button
                      type="button"
                      className="flex max-w-full min-w-0 items-center gap-2 rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => onSelect(child)}
                      title={child.path}
                    >
                      <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{child.name}</span>
                    </button>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(child.assetCount)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(child.childCount)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{formatDate(child.createdAt)}</TableCell>
                  <TableCell className="pr-3 text-right">
                    <FolderActionsMenu
                      folder={child}
                      perms={perms}
                      onAction={onAction}
                      onOpen={() => onSelect(child)}
                      triggerLabel={`Actions for folder ${child.name}`}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
