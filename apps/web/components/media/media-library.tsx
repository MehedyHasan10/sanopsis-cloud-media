'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Clock, FolderPlus, FolderX, Info, Layers, SearchX, Star, Trash2, Upload, Files, ImagePlus } from 'lucide-react';
import { CATEGORY_LABELS, type AssetCategory, type AssetDto, type FolderDto, type ProjectDto } from '@cloudmedia/shared';
import type { DuplicateGroup, TagCount } from '@/lib/api-contract-extensions';
import { AssetDetailSheet } from '@/components/assets/asset-detail-sheet';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { PaginationBar } from '@/components/common/pagination-bar';
import { RequireProject } from '@/components/common/require-project';
import { CreateFolderDialog } from '@/components/folders/folder-dialogs';
import { UploadButton, UploadDropzone } from '@/components/uploads/upload-dropzone';
import { useUploadActions } from '@/components/uploads/upload-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatNumber } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { AssetActionsProvider } from './asset-actions';
import { AssetGrid, AssetGridSkeleton } from './asset-grid';
import { AssetTable, AssetTableSkeleton } from './asset-table';
import { BulkBar } from './bulk-bar';
import { DuplicatesView } from './duplicates-view';
import { FolderBreadcrumbs, FolderSheetButton, FolderSidebar } from './folder-nav';
import { fetchAssets, fetchFolders, isBusyStatus, useFavoriteMutation } from './media-data';
import { useMediaParams, type MediaView } from './media-params';
import { ActiveFilterChips, MediaToolbar } from './media-toolbar';
import { useSelection } from './use-selection';

const VIEW_TABS: Array<{ id: MediaView; label: string; icon: typeof Star }> = [
  { id: 'all', label: 'All', icon: Layers },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'recent', label: 'Recent', icon: Clock },
  { id: 'trash', label: 'Recycle bin', icon: Trash2 },
  { id: 'duplicates', label: 'Duplicates', icon: Files },
];

/** Media library (all assets or one category) with folders, filters, selection and bulk actions. */
export function MediaLibrary({ category }: { category?: AssetCategory }) {
  return (
    <RequireProject permission="assets:read">
      {({ projectId, project }) => <MediaLibraryView key={projectId} projectId={projectId} project={project} category={category} />}
    </RequireProject>
  );
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

function MediaLibraryView({ projectId, project, category }: { projectId: string; project: ProjectDto; category?: AssetCategory }) {
  const params = useMediaParams(category);
  const { view, folderId, listQuery, assetId, setParams, hasFilters } = params;
  const { can } = useWorkspace();
  // Actions only: subscribing to the upload list would re-render the library on every progress tick.
  // The upload provider itself invalidates asset lists and folders when uploads finish.
  const { openFilePicker } = useUploadActions();

  const canWrite = can('assets:write');
  const canUpload = can('upload');
  const canDelete = can('assets:delete');
  const label = category ? CATEGORY_LABELS[category] : null;
  const title = label ?? 'Media Library';
  const noun = label ? label.toLowerCase() : 'assets';
  const inTrash = view === 'trash';
  const trashRetentionDays = project.trashRetentionDays ?? null;

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const resultsTopRef = useRef<HTMLDivElement>(null);

  // ------------------------------------------------------------------ folders & tags
  const foldersQuery = useQuery({
    queryKey: qk.folders.list(projectId),
    queryFn: ({ signal }) => fetchFolders(projectId, signal),
    staleTime: 30_000,
  });
  const selectedFolder: FolderDto | null = folderId ? (foldersQuery.data?.find((f) => f.id === folderId) ?? null) : null;
  const folderMissing = folderId !== null && foldersQuery.isSuccess && !selectedFolder;
  const folderPath = view === 'all' ? (selectedFolder?.path ?? undefined) : undefined;
  const folderResolving = folderId !== null && !selectedFolder;

  const tagsQuery = useQuery({
    queryKey: qk.assets.tags(projectId),
    queryFn: ({ signal }) => api.get<TagCount[]>('/tags', { query: { projectId }, signal }),
    staleTime: 60_000,
  });

  // ------------------------------------------------------------------ assets
  const listParams = useMemo(() => ({ ...listQuery.query, rootOnly: listQuery.rootOnly }), [listQuery]);
  const assetsQuery = useQuery({
    queryKey: qk.assets.list(projectId, listParams),
    queryFn: ({ signal }) => fetchAssets(projectId, listQuery.query, listQuery.rootOnly, signal),
    enabled: view !== 'duplicates' && !folderMissing,
    // Keep the previous page while the next one loads, but never show live assets as trash (or vice versa).
    placeholderData: (previous, previousQuery) => {
      const prevParams = previousQuery?.queryKey[3] as Record<string, unknown> | undefined;
      return prevParams && prevParams.trash === listQuery.query.trash ? keepPreviousData(previous) : undefined;
    },
    // Poll while anything on the page is still uploading or being scanned.
    refetchInterval: (query) => (query.state.data?.items.some(isBusyStatus) ? 3000 : false),
  });

  const duplicatesQuery = useQuery({
    queryKey: qk.assets.duplicates(projectId),
    queryFn: ({ signal }) => api.get<DuplicateGroup[]>('/assets/duplicates', { query: { projectId }, signal }),
    enabled: view === 'duplicates',
  });
  const duplicateGroups = useMemo(
    () => (category ? duplicatesQuery.data?.filter((g) => g.assets[0]?.category === category) : duplicatesQuery.data),
    [category, duplicatesQuery.data],
  );

  const data = assetsQuery.data;
  const items = useMemo(() => data?.items ?? [], [data]);
  const itemIds = useMemo(() => items.map((a) => a.id), [items]);
  const selection = useSelection(itemIds, JSON.stringify(listParams));
  const selected = useMemo(() => items.filter((a) => selection.ids.has(a.id)), [items, selection.ids]);

  // Deleting the last items of the last page → step back to the last existing page.
  useEffect(() => {
    if (!data || assetsQuery.isPlaceholderData) return;
    if (params.page > data.totalPages && data.totalPages >= 1) {
      setParams({ page: data.totalPages > 1 ? String(data.totalPages) : null }, { resetPage: false });
    }
  }, [assetsQuery.isPlaceholderData, data, params.page, setParams]);

  // Esc clears the selection (unless a dialog, menu or popover is handling it).
  const { count: selectedCount, clear: clearSelection } = selection;
  useEffect(() => {
    if (selectedCount === 0) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTextInput(e.target)) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[data-radix-popper-content-wrapper]')) return;
      clearSelection();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedCount, clearSelection]);

  // ------------------------------------------------------------------ navigation helpers
  // Opening pushes a history entry (Back closes the sheet); closing pops it again when we pushed it,
  // and otherwise (deep link) just drops the parameter.
  const router = useRouter();
  const pushedAsset = useRef(false);
  const openAsset = useCallback(
    (asset: AssetDto) => {
      const current = new URLSearchParams(window.location.search).get('asset');
      if (current === asset.id) return;
      if (current) {
        setParams({ asset: asset.id }, { resetPage: false });
        return;
      }
      pushedAsset.current = true;
      setParams({ asset: asset.id }, { resetPage: false, push: true });
    },
    [setParams],
  );
  useEffect(() => {
    // Closed through the browser's Back button → nothing left to pop.
    if (!assetId) pushedAsset.current = false;
  }, [assetId]);
  const closeAsset = () => {
    if (pushedAsset.current) {
      pushedAsset.current = false;
      router.back();
    } else {
      setParams({ asset: null }, { resetPage: false });
    }
  };

  const navList = useMemo(() => (view === 'duplicates' ? (duplicateGroups ?? []).flatMap((g) => g.assets) : items), [duplicateGroups, items, view]);
  const navigateAsset = (direction: 'prev' | 'next') => {
    const index = navList.findIndex((a) => a.id === assetId);
    if (index < 0) return;
    const next = navList[direction === 'next' ? index + 1 : index - 1];
    if (next) setParams({ asset: next.id }, { resetPage: false });
  };

  const selectFolder = (folder: FolderDto | null) => setParams({ folder: folder?.id ?? null, view: null, recursive: null, asset: null });

  const changeView = (next: string) => setParams({ view: next === 'all' ? null : next, folder: null, recursive: null, asset: null });

  const changePage = (page: number) => {
    setParams({ page: page > 1 ? String(page) : null }, { resetPage: false });
    const top = resultsTopRef.current;
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // ------------------------------------------------------------------ selection handlers
  const favorite = useFavoriteMutation(projectId);
  const onFavorite = (asset: AssetDto) => favorite.mutate({ id: asset.id, favorite: !asset.favorite });

  const onItemClick = (asset: AssetDto, e: MouseEvent) => {
    if (e.shiftKey) {
      e.preventDefault();
      selection.selectRange(asset.id);
    } else if (e.metaKey || e.ctrlKey || selection.count > 0) {
      selection.toggle(asset.id);
    } else if (isCoarsePointer()) {
      openAsset(asset);
    }
  };
  const onCheckbox = (asset: AssetDto, shiftKey: boolean) => (shiftKey ? selection.selectRange(asset.id) : selection.toggle(asset.id));
  const toggleAll = () => (selection.allSelected ? selection.clear() : selection.selectAll());

  const onResultsKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isTextInput(e.target) && items.length > 0) {
      e.preventDefault();
      selection.selectAll();
    }
  };

  // ------------------------------------------------------------------ render pieces
  const folderNavProps = {
    projectId,
    selectedFolderId: view === 'all' ? folderId : null,
    onSelect: selectFolder,
    canManage: canWrite,
    onCreateFolder: canWrite ? () => setCreateFolderOpen(true) : undefined,
  };

  const uploadTarget = folderPath;
  const dropDisabled = !canUpload || (view !== 'all' && view !== 'recent') || folderResolving;

  const uploadAction = canUpload ? (
    <Button disabled={folderResolving} onClick={() => openFilePicker({ folder: uploadTarget })}>
      <Upload /> Upload files
    </Button>
  ) : null;
  const dropHint = canUpload ? 'or drag and drop files and folders anywhere in this area' : null;

  const renderEmpty = () => {
    if (hasFilters) {
      return (
        <EmptyState
          icon={SearchX}
          title={`No ${noun} match these filters`}
          description="Try a different search term or remove some filters."
          action={
            <Button variant="outline" onClick={params.clearFilters}>
              Clear filters
            </Button>
          }
        />
      );
    }
    switch (view) {
      case 'favorites':
        return <EmptyState icon={Star} title="No favorites yet" description={`Star ${noun} from the grid, the list or the details panel to collect them here.`} />;
      case 'recent':
        return (
          <EmptyState
            icon={Clock}
            title="Nothing uploaded in the last 7 days"
            description={[`Recently uploaded ${noun} appear here.`, dropHint ? `Upload ${dropHint}.` : null].filter(Boolean).join(' ')}
            action={uploadAction}
          />
        );
      case 'trash':
        return (
          <EmptyState
            icon={Trash2}
            title="The recycle bin is empty"
            description={
              trashRetentionDays
                ? `Deleted ${noun} stay here for ${pluralDays(trashRetentionDays)} before they are removed permanently.`
                : `Deleted ${noun} stay here until they are removed permanently.`
            }
          />
        );
      default:
        if (listQuery.rootOnly) {
          return (
            <EmptyState
              icon={Layers}
              title={`No ${noun} at the top level`}
              description="Files inside folders are hidden while “Include subfolders” is off."
              action={
                <Button variant="outline" onClick={() => setParams({ recursive: '1' })}>
                  Include subfolders
                </Button>
              }
            />
          );
        }
        if (selectedFolder) {
          return (
            <EmptyState
              icon={ImagePlus}
              title={`“${selectedFolder.name}” is empty`}
              description={
                canUpload
                  ? `Upload ${noun} into this folder ${dropHint}.`
                  : params.recursive
                    ? `This folder and its subfolders contain no ${noun}.`
                    : `This folder contains no ${noun}.`
              }
              action={uploadAction}
            />
          );
        }
        return (
          <EmptyState
            icon={ImagePlus}
            title={label ? `No ${noun} yet` : 'Your media library is empty'}
            description={canUpload ? `Upload ${noun} to start transforming and delivering them — ${dropHint}.` : `No ${noun} have been uploaded to this project yet.`}
            action={uploadAction}
          />
        );
    }
  };

  const renderResults = () => {
    if (folderMissing) {
      return (
        <EmptyState
          icon={FolderX}
          title="Folder not found"
          description="It may have been renamed, moved or deleted."
          action={
            <Button variant="outline" onClick={() => selectFolder(null)}>
              Go to Home
            </Button>
          }
        />
      );
    }
    if (assetsQuery.isError && !data) return <ErrorState error={assetsQuery.error} onRetry={() => void assetsQuery.refetch()} />;
    if (!data) {
      return params.layout === 'grid' ? <AssetGridSkeleton count={Math.min(params.pageSize, 18)} /> : <AssetTableSkeleton rows={Math.min(params.pageSize, 12)} />;
    }
    if (items.length === 0) return renderEmpty();
    const common = {
      items,
      isSelected: (id: string) => selection.ids.has(id),
      selectionActive: selection.count > 0,
      inTrash,
      onItemClick,
      onCheckbox,
      onOpen: openAsset,
      onFavorite,
    };
    return (
      <div className={cn('space-y-3 transition-opacity', assetsQuery.isPlaceholderData && 'opacity-60')} aria-busy={assetsQuery.isFetching}>
        {assetsQuery.isError ? (
          <ErrorState compact error={assetsQuery.error} title="Could not refresh the list" onRetry={() => void assetsQuery.refetch()} />
        ) : null}
        {params.layout === 'grid' ? (
          <AssetGrid {...common} />
        ) : (
          <AssetTable {...common} allSelected={selection.allSelected} someSelected={selection.someSelected} onToggleAll={toggleAll} />
        )}
      </div>
    );
  };

  const showResultsHeader = view !== 'duplicates' && !folderMissing && !!data && items.length > 0;

  return (
    <AssetActionsProvider projectId={projectId} trashRetentionDays={trashRetentionDays} onOpen={openAsset}>
      <PageHeader
        title={title}
        description={
          label
            ? `Browse, filter and manage every ${label.toLowerCase().replace(/s$/, '')} file in ${project.name}.`
            : `Upload, organize, search and deliver every asset in ${project.name}.`
        }
        actions={
          <>
            {canWrite ? (
              <Button variant="outline" disabled={folderResolving} onClick={() => setCreateFolderOpen(true)}>
                <FolderPlus /> New folder
              </Button>
            ) : null}
            {/* Until the open folder resolves to a path, uploads would land in Home — keep the button inert. */}
            {canUpload ? (
              folderResolving ? (
                <Button disabled>
                  <Upload /> Upload
                </Button>
              ) : (
                <UploadButton folder={uploadTarget} />
              )
            ) : null}
          </>
        }
      />

      <Tabs value={view} onValueChange={changeView} className="gap-4">
        <TabsList aria-label="Library views">
          {VIEW_TABS.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} className="px-3">
              <tab.icon aria-hidden />
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={view} className="min-w-0">
          <div className="flex gap-6">
            <FolderSidebar {...folderNavProps} />

            <div className="min-w-0 flex-1 space-y-3">
              {view !== 'duplicates' ? (
                <>
                  <MediaToolbar
                    params={params}
                    fixedCategory={category}
                    tags={tagsQuery.data}
                    tagsLoading={tagsQuery.isLoading}
                    tagsError={tagsQuery.error}
                    leading={<FolderSheetButton {...folderNavProps} currentName={view === 'all' ? (selectedFolder?.name ?? null) : null} />}
                  />
                  <ActiveFilterChips params={params} fixedCategory={category} />
                </>
              ) : (
                <div className="lg:hidden">
                  <FolderSheetButton {...folderNavProps} currentName={null} />
                </div>
              )}

              {view === 'all' ? (
                <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <FolderBreadcrumbs folder={selectedFolder} folders={foldersQuery.data} onSelect={selectFolder} />
                  <div className="flex items-center gap-2">
                    <Switch
                      id="media-include-subfolders"
                      checked={params.recursive}
                      onCheckedChange={(checked) => setParams({ recursive: checked ? '1' : '0' })}
                    />
                    <Label htmlFor="media-include-subfolders" className="text-sm font-normal whitespace-nowrap text-muted-foreground">
                      Include subfolders
                    </Label>
                  </div>
                </div>
              ) : null}

              {view === 'trash' ? (
                <p className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {trashRetentionDays
                    ? `Deleted assets are kept for ${pluralDays(trashRetentionDays)} and then removed permanently. Restore them to make them available again.`
                    : 'Deleted assets are kept here until they are removed permanently. Restore them to make them available again.'}
                </p>
              ) : null}

              <div ref={resultsTopRef} className="scroll-mt-4" />

              {view === 'duplicates' ? (
                <DuplicatesView
                  projectId={projectId}
                  groups={duplicateGroups}
                  isLoading={duplicatesQuery.isLoading}
                  error={duplicatesQuery.error}
                  onRetry={() => void duplicatesQuery.refetch()}
                  canDelete={canDelete}
                  onOpen={openAsset}
                />
              ) : (
                <UploadDropzone folder={uploadTarget} disabled={dropDisabled} className="rounded-lg">
                  <div onKeyDown={onResultsKeyDown} className="space-y-3">
                    {showResultsHeader ? (
                      <div className="flex items-center gap-3 text-sm text-muted-foreground">
                        {params.layout === 'grid' ? (
                          <Checkbox
                            aria-label={selection.allSelected ? 'Deselect all on this page' : 'Select all on this page'}
                            checked={selection.allSelected ? true : selection.someSelected ? 'indeterminate' : false}
                            onCheckedChange={toggleAll}
                          />
                        ) : null}
                        <span className="tabular-nums">
                          {formatNumber(data.total)} {data.total === 1 ? noun.replace(/s$/, '') : noun}
                          {assetsQuery.isFetching && !assetsQuery.isLoading ? <span className="sr-only"> (refreshing)</span> : null}
                        </span>
                        {items.some(isBusyStatus) ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-info">
                            <span className="size-1.5 animate-pulse rounded-full bg-info" aria-hidden /> Processing — refreshing automatically
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {renderResults()}
                  </div>
                </UploadDropzone>
              )}

              {view !== 'duplicates' && data && data.total > 0 && !folderMissing ? (
                <PaginationBar
                  page={data.page}
                  pageSize={params.pageSize}
                  total={data.total}
                  totalPages={data.totalPages}
                  onPageChange={changePage}
                  onPageSizeChange={params.setPageSize}
                  disabled={assetsQuery.isPlaceholderData}
                />
              ) : null}

              {selection.count > 0 && view !== 'duplicates' ? (
                <BulkBar
                  projectId={projectId}
                  selected={selected}
                  pageCount={items.length}
                  inTrash={inTrash}
                  trashRetentionDays={trashRetentionDays}
                  projectTags={tagsQuery.data}
                  onSelectAll={selection.selectAll}
                  onClear={selection.clear}
                  onDone={(failedIds) => {
                    selection.clear();
                    if (failedIds.length) selection.setMany(failedIds, true);
                  }}
                />
              ) : null}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <CreateFolderDialog
        open={createFolderOpen}
        onOpenChange={setCreateFolderOpen}
        projectId={projectId}
        parentId={view === 'all' && selectedFolder ? selectedFolder.id : undefined}
      />

      <AssetDetailSheet
        assetId={assetId}
        onOpenChange={(open: boolean) => {
          if (!open) closeAsset();
        }}
        onNavigate={navigateAsset}
      />
    </AssetActionsProvider>
  );
}

function pluralDays(days: number): string {
  return `${formatNumber(days)} ${days === 1 ? 'day' : 'days'}`;
}
