'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { FolderDto } from '@cloudmedia/shared';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';

/** Every folder of the project (`GET /folders?projectId=`), shared by the tree, pickers and the folders page. */
export function useFolders(projectId: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: qk.folders.list(projectId),
    queryFn: ({ signal }) => api.get<FolderDto[]>('/folders', { query: { projectId }, projectId, signal }),
    enabled: !!projectId && (options?.enabled ?? true),
    staleTime: 30_000,
  });
}

export interface FolderIndex {
  all: FolderDto[];
  byId: Map<string, FolderDto>;
  /** Children per parent id (null = root), sorted by name. */
  children: Map<string | null, FolderDto[]>;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function buildFolderIndex(folders: readonly FolderDto[]): FolderIndex {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const children = new Map<string | null, FolderDto[]>();
  for (const folder of folders) {
    // Orphans (parent not visible) are shown at the top level.
    const parent = folder.parentId && byId.has(folder.parentId) ? folder.parentId : null;
    const list = children.get(parent);
    if (list) list.push(folder);
    else children.set(parent, [folder]);
  }
  for (const list of children.values()) list.sort((a, b) => collator.compare(a.name, b.name));
  return { all: [...folders], byId, children };
}

/** Ancestors from the top level down to the folder's parent. */
export function folderAncestors(index: FolderIndex, folderId: string | null): FolderDto[] {
  const chain: FolderDto[] = [];
  const seen = new Set<string>();
  let current = folderId ? index.byId.get(folderId) : undefined;
  while (current?.parentId && !seen.has(current.parentId)) {
    seen.add(current.parentId);
    const parent = index.byId.get(current.parentId);
    if (!parent) break;
    chain.unshift(parent);
    current = parent;
  }
  return chain;
}

/** Ids of all descendants (not including the folder itself). */
export function folderDescendantIds(index: FolderIndex, folderId: string): Set<string> {
  const result = new Set<string>();
  const stack = [...(index.children.get(folderId) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    if (result.has(next.id)) continue;
    result.add(next.id);
    stack.push(...(index.children.get(next.id) ?? []));
  }
  return result;
}

/** Refreshes folder and asset data after a folder mutation (paths and public ids may change). */
export function invalidateFolderData(queryClient: QueryClient, projectId: string | null): void {
  void queryClient.invalidateQueries({ queryKey: qk.folders.all(projectId) });
  void queryClient.invalidateQueries({ queryKey: qk.assets.all(projectId) });
  // Asset detail queries embed folderPath / publicId.
  void queryClient.invalidateQueries({ queryKey: ['asset'] });
}

/** Mirrors the server limit (folder names are at most 64 characters). */
export const FOLDER_NAME_MAX_LENGTH = 64;

export function validateFolderName(raw: string, siblings: readonly FolderDto[] = [], selfId?: string): string | null {
  const name = raw.trim();
  if (!name) return 'Enter a folder name.';
  if (name.length > FOLDER_NAME_MAX_LENGTH) return `Use at most ${FOLDER_NAME_MAX_LENGTH} characters.`;
  if (name.includes('/') || name.includes('\\')) return 'Folder names cannot contain “/”.';
  if (name === '.' || name === '..') return 'This name is reserved.';
  if (siblings.some((f) => f.id !== selfId && f.name === name)) return 'A folder with this name already exists here.';
  return null;
}
