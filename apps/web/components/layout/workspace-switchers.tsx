'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Building2, Check, ChevronsUpDown, FolderKanban, Plus } from 'lucide-react';
import { ROLE_LABELS, type EnvironmentKind } from '@cloudmedia/shared';
import { EnvironmentBadge, ENVIRONMENT_LABELS } from '@/components/common/badges';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const ENV_ORDER: EnvironmentKind[] = ['DEVELOPMENT', 'STAGING', 'PRODUCTION'];

export function OrganizationSwitcher({ className }: { className?: string }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  if (ws.isLoading && !ws.organization) return <Skeleton className={cn('h-8 w-40', className)} />;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" role="combobox" aria-expanded={open} aria-label="Switch organization" className={cn('max-w-[220px] justify-between gap-2 px-2', className)}>
          <Building2 className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{ws.organization?.name ?? 'No organization'}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Find organization…" />
          <CommandList>
            <CommandEmpty>No organization found.</CommandEmpty>
            <CommandGroup heading="Organizations">
              {ws.organizations.map((org) => (
                <CommandItem
                  key={org.id}
                  value={`${org.name} ${org.slug} ${org.id}`}
                  onSelect={() => {
                    ws.setOrganizationId(org.id);
                    setOpen(false);
                  }}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{org.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {org.role ? ROLE_LABELS[org.role] : 'Member'} · {org.projectCount} projects
                    </span>
                  </div>
                  {org.id === ws.organization?.id ? <Check className="size-4" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value="create organization"
                onSelect={() => {
                  setOpen(false);
                  router.push('/settings?tab=organization');
                }}
              >
                <Plus className="size-4" /> Create organization
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function ProjectSwitcher({ className }: { className?: string }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  if (ws.isLoading && !ws.project) return <Skeleton className={cn('h-8 w-44', className)} />;
  const envs = ws.project ? ENV_ORDER.filter((e) => ws.project!.environments.some((ref) => ref.environment === e) || ws.project!.environment === e) : [];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label="Switch project or environment" className={cn('max-w-[260px] justify-between gap-2 px-2', className)}>
          <FolderKanban className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{ws.project?.name ?? 'Select project'}</span>
          {ws.environment ? <EnvironmentBadge environment={ws.environment} short className="h-5 px-1.5 text-[10px]" /> : null}
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        {ws.project && envs.length > 1 ? (
          <div className="space-y-2 border-b p-3">
            <p className="text-xs font-medium text-muted-foreground">Environment</p>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              className="w-full"
              value={ws.environment ?? undefined}
              onValueChange={(value) => {
                if (value) ws.setEnvironment(value as EnvironmentKind);
              }}
            >
              {envs.map((env) => (
                <ToggleGroupItem key={env} value={env} className="flex-1 text-xs" aria-label={ENVIRONMENT_LABELS[env]}>
                  {ENVIRONMENT_LABELS[env]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {ws.activeProject ? (
              <p className="truncate font-mono text-xs text-muted-foreground" title="Cloud name">
                {ws.activeProject.cloudName}
              </p>
            ) : null}
          </div>
        ) : null}
        <Command>
          <CommandInput placeholder="Find project…" />
          <CommandList>
            <CommandEmpty>No project found.</CommandEmpty>
            <CommandGroup heading={ws.organization ? `Projects in ${ws.organization.name}` : 'Projects'}>
              {ws.rootProjects.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`${p.name} ${p.cloudName} ${p.id}`}
                  onSelect={() => {
                    ws.setProjectId(p.id);
                    setOpen(false);
                  }}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{p.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{p.cloudName}</span>
                  </div>
                  {p.environments.length > 1 ? <span className="text-xs text-muted-foreground">{p.environments.length} envs</span> : null}
                  {p.id === ws.project?.id ? <Check className="size-4" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value="manage projects"
                onSelect={() => {
                  setOpen(false);
                  router.push('/projects');
                }}
              >
                <Plus className="size-4" /> {ws.canOrg('project:create') ? 'Create or manage projects' : 'Manage projects'}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
