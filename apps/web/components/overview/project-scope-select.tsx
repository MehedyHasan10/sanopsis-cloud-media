'use client';

import { useMemo } from 'react';
import type { ProjectDto } from '@cloudmedia/shared';
import { EnvironmentBadge } from '@/components/common/badges';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export const ALL_PROJECTS = 'all';

/** Projects grouped as root (production) project followed by its environment projects. */
export function groupProjects(projects: readonly ProjectDto[]): Array<{ root: ProjectDto; items: ProjectDto[] }> {
  const ids = new Set(projects.map((p) => p.id));
  const roots = projects.filter((p) => !p.parentId || !ids.has(p.parentId));
  return roots
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((root) => ({ root, items: [root, ...projects.filter((p) => p.parentId === root.id)] }));
}

/**
 * "All projects" + every project (each environment separately) of the current organization.
 * `value` is a project id or ALL_PROJECTS.
 */
export function ProjectScopeSelect({
  projects,
  value,
  onChange,
  allLabel = 'All projects',
  disabled,
  className,
  id,
}: {
  projects: readonly ProjectDto[];
  value: string;
  onChange: (value: string) => void;
  allLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const groups = useMemo(() => groupProjects(projects), [projects]);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} size="sm" className={cn('w-full sm:w-56', className)} aria-label="Project scope">
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_PROJECTS}>{allLabel}</SelectItem>
        {groups.map(({ root, items }) => (
          <SelectGroup key={root.id}>
            <SelectSeparator />
            <SelectLabel>{root.name}</SelectLabel>
            {items.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                <span className="truncate">{p.name}</span>
                <EnvironmentBadge environment={p.environment} short className="px-1 py-0 text-[10px]" />
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
