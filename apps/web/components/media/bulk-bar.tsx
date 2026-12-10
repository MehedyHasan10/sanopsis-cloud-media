'use client';

import { useMemo, useState } from 'react';
import {
  ArchiveRestore,
  CheckCheck,
  Copy,
  Download,
  EyeOff,
  FolderInput,
  Globe,
  MoreHorizontal,
  Star,
  StarOff,
  Tag,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import type { AssetDto, FolderDto } from '@cloudmedia/shared';
import type { BulkAction, TagCount } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { FolderPickerDialog } from '@/components/folders/folder-dialogs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { toastError } from '@/lib/errors';
import { cn, formatNumber, pluralize } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { downloadZip, useBulkAction, type BulkBody } from './media-data';
import { TagsDialog, type TagSuggestion } from './tags-dialog';

/**
 * Floating action bar for the current selection (POST /assets/bulk, POST /assets/bulk/download).
 * After an action, only the assets that failed stay selected.
 */
export function BulkBar({
  projectId,
  selected,
  pageCount,
  inTrash,
  trashRetentionDays,
  projectTags,
  onSelectAll,
  onClear,
  onDone,
}: {
  projectId: string;
  selected: AssetDto[];
  /** Number of assets on the current page. */
  pageCount: number;
  inTrash: boolean;
  trashRetentionDays: number | null;
  projectTags: TagCount[] | undefined;
  onSelectAll: () => void;
  onClear: () => void;
  /** Called with the ids that failed (to keep them selected). */
  onDone: (failedIds: string[]) => void;
}) {
  const { can } = useWorkspace();
  const canWrite = can('assets:write');
  const canDelete = can('assets:delete');
  const canPublish = can('assets:publish');

  // Dialog kinds outlive the open flags so titles stay intact during the close animation.
  const [confirm, setConfirm] = useState<'delete' | 'purge'>('delete');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [picker, setPicker] = useState<'move' | 'copy'>('move');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tagMode, setTagMode] = useState<'add' | 'remove'>('add');
  const [tagsOpen, setTagsOpen] = useState(false);
  const openConfirm = (kind: 'delete' | 'purge') => {
    setConfirm(kind);
    setConfirmOpen(true);
  };
  const openPicker = (kind: 'move' | 'copy') => {
    setPicker(kind);
    setPickerOpen(true);
  };
  const openTags = (mode: 'add' | 'remove') => {
    setTagMode(mode);
    setTagsOpen(true);
  };
  const [zipping, setZipping] = useState(false);

  const names = useMemo(() => new Map(selected.map((a) => [a.id, a.filename])), [selected]);
  const bulk = useBulkAction(projectId, (id) => names.get(id));
  const ids = useMemo(() => selected.map((a) => a.id), [selected]);
  const count = selected.length;

  /** Runs a bulk action; request errors propagate (per-asset failures are reported by the mutation). */
  const run = async (action: BulkAction, extra: Omit<BulkBody, 'action' | 'ids'> = {}) => {
    const result = await bulk.mutateAsync({ action, ids, ...extra });
    onDone((result.failed ?? []).map((f) => f.id));
  };

  /** For dialogs that keep themselves open on a thrown error but do not report it. */
  const runFromDialog = async (action: BulkAction, extra: Omit<BulkBody, 'action' | 'ids'> = {}) => {
    try {
      await run(action, extra);
    } catch (err) {
      toastError(err);
      throw err;
    }
  };

  const runFromButton = (action: BulkAction) => {
    run(action).catch((err: unknown) => toastError(err));
  };

  const allFavorite = selected.every((a) => a.favorite);
  const noneFavorite = selected.every((a) => !a.favorite);
  const allPublic = selected.every((a) => a.access === 'PUBLIC');
  const nonePublic = selected.every((a) => a.access !== 'PUBLIC');

  const selectionTags: TagSuggestion[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of selected) for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, n]) => ({ tag, count: n }));
  }, [selected]);

  const busy = bulk.isPending;
  const retention = trashRetentionDays && trashRetentionDays > 0 ? pluralize(trashRetentionDays, 'day') : null;

  const label = (text: string) => <span className="hidden md:inline">{text}</span>;

  return (
    <>
      <div
        role="toolbar"
        aria-label="Bulk actions"
        className={cn(
          'sticky bottom-3 z-30 mt-4 flex items-center gap-1.5 rounded-xl border bg-popover/95 p-1.5 text-popover-foreground shadow-lg backdrop-blur',
          'supports-[backdrop-filter]:bg-popover/85 animate-in fade-in-0 slide-in-from-bottom-2',
        )}
      >
        <Button variant="ghost" size="icon-sm" aria-label="Clear selection" title="Clear selection (Esc)" onClick={onClear}>
          <X />
        </Button>
        <span className="pr-1 text-sm font-medium whitespace-nowrap tabular-nums" aria-live="polite">
          {formatNumber(count)} selected
        </span>
        {count < pageCount ? (
          <Button variant="ghost" size="sm" className="hidden sm:inline-flex" onClick={onSelectAll}>
            <CheckCheck /> Select all {formatNumber(pageCount)}
          </Button>
        ) : null}
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-6" />

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {inTrash ? (
            canDelete ? (
              <>
                <Button variant="ghost" size="sm" className="hidden sm:inline-flex" disabled={busy} onClick={onClear}>
                  Clear selection
                </Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => runFromButton('restore')}>
                  <ArchiveRestore /> Restore
                </Button>
                <Button variant="destructive" size="sm" disabled={busy} onClick={() => openConfirm('purge')}>
                  <Trash2 /> Delete permanently
                </Button>
              </>
            ) : null
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                loading={zipping}
                aria-label="Download as ZIP"
                title="Download as ZIP"
                onClick={async () => {
                  setZipping(true);
                  try {
                    await downloadZip(ids);
                  } finally {
                    setZipping(false);
                  }
                }}
              >
                {zipping ? null : <Download />}
                {label('Download')}
              </Button>
              {canWrite ? (
                <>
                  <Button variant="ghost" size="sm" disabled={busy} aria-label="Move to folder" title="Move to folder" onClick={() => openPicker('move')}>
                    <FolderInput />
                    {label('Move')}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} aria-label="Copy to folder" title="Copy to folder" onClick={() => openPicker('copy')}>
                    <Copy />
                    {label('Copy')}
                  </Button>
                </>
              ) : null}
              {canDelete ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label="Move to recycle bin"
                  title="Move to recycle bin"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => openConfirm('delete')}
                >
                  <Trash2 />
                  {label('Delete')}
                </Button>
              ) : null}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" disabled={busy} aria-label="More bulk actions">
                    <MoreHorizontal />
                    {label('More')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-56">
                  {!allFavorite ? (
                    <DropdownMenuItem onSelect={() => runFromButton('favorite')}>
                      <Star /> Add to favorites
                    </DropdownMenuItem>
                  ) : null}
                  {!noneFavorite ? (
                    <DropdownMenuItem onSelect={() => runFromButton('unfavorite')}>
                      <StarOff /> Remove from favorites
                    </DropdownMenuItem>
                  ) : null}
                  {canWrite ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => openTags('add')}>
                        <Tag /> Add tags…
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openTags('remove')}>
                        <Tags /> Remove tags…
                      </DropdownMenuItem>
                    </>
                  ) : null}
                  {canPublish ? (
                    <>
                      <DropdownMenuSeparator />
                      {!allPublic ? (
                        <DropdownMenuItem onSelect={() => runFromButton('publish')}>
                          <Globe /> Publish
                        </DropdownMenuItem>
                      ) : null}
                      {!nonePublic ? (
                        <DropdownMenuItem onSelect={() => runFromButton('unpublish')}>
                          <EyeOff /> Unpublish
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          confirm === 'purge'
            ? `Delete ${pluralize(count, 'asset')} permanently?`
            : `Move ${pluralize(count, 'asset')} to the recycle bin?`
        }
        description={
          confirm === 'purge'
            ? 'The original files, their versions and every generated derivative are removed. This cannot be undone.'
            : retention
              ? `They can be restored from the recycle bin for ${retention}.`
              : 'They can be restored from the recycle bin until they are purged.'
        }
        confirmLabel={confirm === 'purge' ? `Delete ${formatNumber(count)} permanently` : 'Move to recycle bin'}
        onConfirm={() => runFromDialog(confirm === 'purge' ? 'purge' : 'delete')}
      />

      <FolderPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        projectId={projectId}
        title={picker === 'copy' ? `Copy ${pluralize(count, 'asset')}` : `Move ${pluralize(count, 'asset')}`}
        description={
          picker === 'copy'
            ? 'Copies get their own public IDs in the selected folder.'
            : 'Public IDs are re-rooted under the selected folder; delivery URLs that include the folder change.'
        }
        confirmLabel={picker === 'copy' ? 'Copy here' : 'Move here'}
        // The picker toasts a thrown error and stays open; it closes itself when this resolves.
        onConfirm={(folder: FolderDto | null) => run(picker === 'copy' ? 'copy' : 'move', { folderId: folder?.id ?? null })}
      />

      <TagsDialog
        open={tagsOpen}
        onOpenChange={setTagsOpen}
        mode={tagMode}
        count={count}
        suggestions={tagMode === 'remove' ? selectionTags : (projectTags ?? []).map((t) => ({ tag: t.tag, count: t.count }))}
        onSubmit={(tags) => runFromDialog(tagMode === 'remove' ? 'untag' : 'tag', { tags })}
      />
    </>
  );
}
