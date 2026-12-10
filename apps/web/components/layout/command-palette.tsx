'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTheme } from 'next-themes';
import { FolderKanban, FolderOpen, FolderUp, Keyboard, Laptop, LogOut, Moon, ShieldCheck, Sun, Upload } from 'lucide-react';
import { AssetThumb } from '@/components/common/asset-thumb';
import { EnvironmentBadge } from '@/components/common/badges';
import { useUploads } from '@/components/uploads/upload-provider';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandLoading,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import type { SearchResults } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { DASHBOARD_NAV_ITEMS } from './nav';
import { useShell } from './shell-context';

function matches(query: string, ...fields: Array<string | undefined>): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(q));
}

export function CommandPalette() {
  const router = useRouter();
  const { paletteOpen, setPaletteOpen, setShortcutsOpen } = useShell();
  const ws = useWorkspace();
  const { user, logout } = useAuth();
  const uploads = useUploads();
  const { setTheme } = useTheme();
  const [query, setQuery] = useState('');
  const q = query.trim();
  const debounced = useDebouncedValue(q, 250);

  const search = useQuery({
    queryKey: qk.search(debounced, ws.organization?.id ?? null),
    queryFn: ({ signal }) =>
      api.get<SearchResults>('/search', { query: { q: debounced, organizationId: ws.organization?.id, limit: 8 }, signal }),
    enabled: paletteOpen && debounced.length >= 2,
    staleTime: 15_000,
  });

  const pages = useMemo(
    () => DASHBOARD_NAV_ITEMS.filter((item) => (!item.permission || ws.can(item.permission)) && matches(q, item.title, ...(item.keywords ?? []))),
    [q, ws],
  );
  const projects = useMemo(() => ws.rootProjects.filter((p) => matches(q, p.name, p.cloudName)).slice(0, 8), [q, ws.rootProjects]);

  const run = (fn: () => void) => {
    setPaletteOpen(false);
    setQuery('');
    fn();
  };

  const actions = [
    { id: 'upload', label: 'Upload files', icon: Upload, shortcut: 'U', show: ws.can('upload'), run: () => uploads.openFilePicker() },
    { id: 'upload-folder', label: 'Upload a folder', icon: FolderUp, show: ws.can('upload'), run: () => uploads.openFilePicker({ directory: true }) },
    { id: 'theme-light', label: 'Switch to light theme', icon: Sun, show: true, run: () => setTheme('light') },
    { id: 'theme-dark', label: 'Switch to dark theme', icon: Moon, show: true, run: () => setTheme('dark') },
    { id: 'theme-system', label: 'Use system theme', icon: Laptop, show: true, run: () => setTheme('system') },
    { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard, shortcut: '?', show: true, run: () => setShortcutsOpen(true) },
    { id: 'admin', label: 'Open admin panel', icon: ShieldCheck, show: user?.platformRole === 'SUPER_ADMIN', run: () => router.push('/admin') },
    {
      id: 'logout',
      label: 'Sign out',
      icon: LogOut,
      show: true,
      run: () => {
        void logout().finally(() => router.replace('/login'));
      },
    },
  ].filter((a) => a.show && matches(q, a.label));

  const results = search.data;
  const showSearch = debounced.length >= 2;

  return (
    <CommandDialog
      open={paletteOpen}
      onOpenChange={(open) => {
        setPaletteOpen(open);
        if (!open) setQuery('');
      }}
      title="Command palette"
      description="Navigate, switch projects and search assets"
      shouldFilter={false}
    >
      <CommandInput placeholder="Search pages, projects and assets…" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-[min(460px,70vh)]">
        {showSearch && search.isFetching && !results ? <CommandLoading>Searching…</CommandLoading> : null}
        <CommandEmpty>{showSearch && search.isFetching ? 'Searching…' : 'No results found.'}</CommandEmpty>

        {showSearch && search.isError ? (
          <CommandGroup heading="Search">
            <CommandItem disabled value="search-error">
              <span className="text-destructive">Search failed: {errorMessage(search.error)}</span>
            </CommandItem>
          </CommandGroup>
        ) : null}

        {showSearch && results?.assets.length ? (
          <CommandGroup heading="Assets">
            {results.assets.map((a) => (
              <CommandItem key={a.id} value={`asset-${a.id}`} onSelect={() => run(() => router.push(`/media/${a.id}`))}>
                <AssetThumb asset={a} className="size-8 shrink-0 rounded" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{a.filename}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">{a.publicId}</span>
                </div>
                <span className="text-xs text-muted-foreground">{formatBytes(a.size)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {showSearch && results?.folders.length ? (
          <CommandGroup heading="Folders">
            {results.folders.map((f) => (
              <CommandItem
                key={f.id}
                value={`folder-${f.id}`}
                onSelect={() =>
                  run(() => {
                    const project = ws.projects.find((p) => p.id === f.projectId);
                    if (project) {
                      ws.setProjectId(project.parentId ?? project.id);
                      if (project.parentId) ws.setEnvironment(project.environment);
                    }
                    router.push(`/media?folder=${encodeURIComponent(f.id)}`);
                  })
                }
              >
                <FolderOpen className="size-4" />
                <span className="truncate">{f.path || f.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {pages.length ? (
          <CommandGroup heading="Pages">
            {pages.map((item) => (
              <CommandItem key={item.href} value={`page-${item.href}`} onSelect={() => run(() => router.push(item.href))}>
                <item.icon className="size-4" />
                <span>{item.title}</span>
                {item.shortcut ? <CommandShortcut>G {item.shortcut.toUpperCase()}</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {projects.length ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Switch project">
              {projects.map((p) => (
                <CommandItem key={p.id} value={`project-${p.id}`} onSelect={() => run(() => ws.setProjectId(p.id))}>
                  <FolderKanban className="size-4" />
                  <span className="truncate">{p.name}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">{p.cloudName}</span>
                  {p.id === ws.project?.id && ws.environment ? <EnvironmentBadge environment={ws.environment} short className="ml-auto" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}

        {showSearch && results?.projects.length ? (
          <CommandGroup heading="Projects in other organizations">
            {results.projects
              .filter((p) => p.organizationId !== ws.organization?.id)
              .map((p) => (
                <CommandItem
                  key={p.id}
                  value={`remote-project-${p.id}`}
                  onSelect={() =>
                    run(() => {
                      ws.setOrganizationId(p.organizationId);
                      router.push('/overview');
                    })
                  }
                >
                  <FolderKanban className="size-4" />
                  <span className="truncate">{p.name}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">{p.cloudName}</span>
                </CommandItem>
              ))}
          </CommandGroup>
        ) : null}

        {actions.length ? (
          <>
            <CommandSeparator />
            <CommandGroup heading="Actions">
              {actions.map((a) => (
                <CommandItem key={a.id} value={`action-${a.id}`} onSelect={() => run(a.run)}>
                  <a.icon className="size-4" />
                  <span>{a.label}</span>
                  {a.shortcut ? <CommandShortcut>{a.shortcut}</CommandShortcut> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        ) : null}
      </CommandList>
    </CommandDialog>
  );
}
