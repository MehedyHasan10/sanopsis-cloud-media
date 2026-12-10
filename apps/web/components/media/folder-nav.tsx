'use client';

import { Fragment, useState } from 'react';
import { FolderPlus, FolderTree as FolderTreeIcon, House } from 'lucide-react';
import type { FolderDto } from '@cloudmedia/shared';
import { FolderTree } from '@/components/folders/folder-tree';
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

interface FolderPanelProps {
  projectId: string;
  selectedFolderId: string | null;
  onSelect: (folder: FolderDto | null) => void;
  canManage: boolean;
  onCreateFolder?: () => void;
}

function FolderPanel({ projectId, selectedFolderId, onSelect, canManage, onCreateFolder, className }: FolderPanelProps & { className?: string }) {
  return (
    <div className={cn('flex min-h-0 flex-col gap-2', className)}>
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Folders</h2>
        {canManage && onCreateFolder ? (
          <Button variant="ghost" size="icon-xs" aria-label="New folder" title="New folder" onClick={onCreateFolder}>
            <FolderPlus />
          </Button>
        ) : null}
      </div>
      <FolderTree projectId={projectId} selectedFolderId={selectedFolderId} onSelect={onSelect} manage={canManage} rootLabel="Home" className="min-h-0 flex-1" />
    </div>
  );
}

/** Desktop (≥ lg) folder sidebar. */
export function FolderSidebar(props: FolderPanelProps) {
  return (
    <aside className="hidden w-60 shrink-0 lg:block" aria-label="Folders">
      <div className="sticky top-4 flex max-h-[calc(100dvh-6rem)] flex-col rounded-lg border bg-card p-2">
        <FolderPanel {...props} className="overflow-y-auto" />
      </div>
    </aside>
  );
}

/** Mobile / tablet: "Folders" button that opens the tree in a sheet. */
export function FolderSheetButton(props: FolderPanelProps & { currentName: string | null }) {
  const [open, setOpen] = useState(false);
  const { currentName, onSelect, ...rest } = props;
  return (
    <>
      <Button variant="outline" className="shrink-0 lg:hidden" onClick={() => setOpen(true)} aria-label={`Folders${currentName ? ` (current: ${currentName})` : ''}`}>
        <FolderTreeIcon />
        <span className="hidden max-w-[8rem] truncate sm:inline">{currentName ?? 'Folders'}</span>
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-[85vw] max-w-sm p-0">
          <SheetHeader className="border-b">
            <SheetTitle>Folders</SheetTitle>
            <SheetDescription>Choose a folder to browse.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            <FolderPanel
              {...rest}
              onSelect={(folder) => {
                onSelect(folder);
                setOpen(false);
              }}
              onCreateFolder={
                rest.onCreateFolder
                  ? () => {
                      setOpen(false);
                      rest.onCreateFolder?.();
                    }
                  : undefined
              }
            />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Home / a / b breadcrumbs built from the folder path; ancestors resolve to ids through the folder list. */
export function FolderBreadcrumbs({
  folder,
  folders,
  onSelect,
}: {
  folder: FolderDto | null;
  folders: FolderDto[] | undefined;
  onSelect: (folder: FolderDto | null) => void;
}) {
  const segments = folder ? folder.path.split('/').filter(Boolean) : [];
  const byPath = new Map((folders ?? []).map((f) => [f.path, f]));
  return (
    <Breadcrumb aria-label="Folder path" className="min-w-0">
      <BreadcrumbList className="flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <BreadcrumbItem className="shrink-0">
          {segments.length === 0 ? (
            <BreadcrumbPage className="inline-flex items-center gap-1.5 font-medium">
              <House className="size-3.5" aria-hidden /> Home
            </BreadcrumbPage>
          ) : (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => onSelect(null)}
            >
              <House className="size-3.5" aria-hidden /> Home
            </button>
          )}
        </BreadcrumbItem>
        {segments.map((name, i) => {
          const path = segments.slice(0, i + 1).join('/');
          const last = i === segments.length - 1;
          const target = last ? folder : byPath.get(path);
          return (
            <Fragment key={path}>
              <BreadcrumbSeparator className="shrink-0" />
              <BreadcrumbItem className="min-w-0 shrink-0">
                {last ? (
                  <BreadcrumbPage className="max-w-[14rem] truncate font-medium">{name}</BreadcrumbPage>
                ) : target ? (
                  <button
                    type="button"
                    className="max-w-[10rem] truncate rounded-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => onSelect(target)}
                  >
                    {name}
                  </button>
                ) : (
                  <span className="max-w-[10rem] truncate">{name}</span>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
