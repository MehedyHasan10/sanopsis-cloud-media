'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ArrowRightLeft, Building2, Check, FolderKanban, HardDrive, Lock, Plus, Search, Settings2, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { EnvironmentKind, ProjectDto } from '@cloudmedia/shared';
import { ENVIRONMENT_LABELS, EnvironmentBadge } from '@/components/common/badges';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { CreateProjectDialog } from '@/components/projects/create-project-dialog';
import { quotaPercent, quotaTone } from '@/components/projects/quota';
import { useSwitchProject } from '@/components/projects/use-switch-project';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn, formatBytes, formatDate, formatNumber } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

export function ProjectsView() {
  const ws = useWorkspace();
  const { organization, projects, rootProjects } = ws;
  const [createOpen, setCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const switchProject = useSwitchProject();
  const currentRootId = ws.project?.id ?? null;

  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const totalStorage = useMemo(() => projects.reduce((sum, p) => sum + p.storageUsedBytes, 0), [projects]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rootProjects;
    return rootProjects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.includes(q) ||
        p.environments.some((e) => e.cloudName.includes(q)) ||
        (p.description ?? '').toLowerCase().includes(q),
    );
  }, [rootProjects, query]);

  const switchTo = (root: ProjectDto, environment?: EnvironmentKind) => {
    switchProject(root.id, environment);
    toast.success(`Switched to ${root.name}${environment ? ` · ${ENVIRONMENT_LABELS[environment]}` : ''}`);
  };

  const canCreate = ws.canOrg('project:create');
  const limitReached = organization ? organization.projectCount >= organization.maxProjects : false;

  const createButton =
    canCreate && organization ? (
      limitReached ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0}>
              <Button disabled>
                <Plus className="size-4" /> New project
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>Project limit reached ({formatNumber(organization.maxProjects)})</TooltipContent>
        </Tooltip>
      ) : (
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> New project
        </Button>
      )
    ) : null;

  if (ws.isLoading) {
    return (
      <div>
        <PageHeader title="Projects" description="Media libraries in your organization." />
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-72" />
          ))}
        </div>
      </div>
    );
  }

  if (ws.error) {
    return (
      <div>
        <PageHeader title="Projects" />
        <ErrorState error={ws.error} onRetry={ws.refetch} />
      </div>
    );
  }

  if (!organization) {
    return (
      <div>
        <PageHeader title="Projects" />
        <EmptyState
          icon={Building2}
          title="No organization"
          description="You are not a member of any organization yet. Create one or accept an invitation to start working with projects."
        />
      </div>
    );
  }

  const projectPercent = quotaPercent(organization.projectCount, organization.maxProjects);
  const storagePercent = quotaPercent(totalStorage, organization.storageQuotaBytes);

  return (
    <div>
      <PageHeader title="Projects" description={`Media libraries in ${organization.name}. Each project has its own delivery namespace, keys and settings.`} actions={createButton} />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Projects"
          icon={FolderKanban}
          value={
            <>
              {formatNumber(organization.projectCount)}
              <span className="text-base font-normal text-muted-foreground"> / {formatNumber(organization.maxProjects)}</span>
            </>
          }
        >
          <Progress className="mt-3 h-1.5" value={projectPercent} indicatorClassName={quotaTone(projectPercent)} aria-label="Projects used" />
        </StatCard>
        <StatCard
          label="Storage used"
          icon={HardDrive}
          value={formatBytes(totalStorage)}
          hint={`of ${formatBytes(organization.storageQuotaBytes)} organization quota · all environments`}
        >
          <Progress className="mt-3 h-1.5" value={storagePercent} indicatorClassName={quotaTone(storagePercent)} aria-label="Storage used" />
        </StatCard>
        <StatCard
          label="Members"
          icon={Users}
          value={formatNumber(organization.memberCount)}
          hint={organization.plan ? `${organization.plan.name} plan` : undefined}
        />
      </div>

      {rootProjects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects yet"
          description={
            canCreate
              ? 'Create your first project to upload, transform and deliver media. You can add staging and development environments at any time.'
              : 'There are no projects you can access in this organization. Ask an owner or administrator to create one or to grant you access.'
          }
          action={createButton}
        />
      ) : (
        <>
          <div className="mb-4 flex items-center gap-2">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter projects" aria-label="Filter projects" className="pl-8" />
            </div>
            <p className="hidden text-sm text-muted-foreground sm:block">
              {formatNumber(visible.length)} of {formatNumber(rootProjects.length)}
            </p>
          </div>
          {visible.length === 0 ? (
            <EmptyState icon={Search} title="No matching projects" description={`No project matches “${query}”.`} action={<Button variant="outline" onClick={() => setQuery('')}>Clear filter</Button>} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((root) => (
                <ProjectCard
                  key={root.id}
                  root={root}
                  byId={byId}
                  active={root.id === currentRootId}
                  activeEnvironment={root.id === currentRootId ? ws.environment : null}
                  onSwitch={switchTo}
                />
              ))}
            </div>
          )}
        </>
      )}

      {canCreate ? (
        <CreateProjectDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          organization={organization}
          onCreated={(project) => switchProject(project.id)}
        />
      ) : null}
    </div>
  );
}

function ProjectCard({
  root,
  byId,
  active,
  activeEnvironment,
  onSwitch,
}: {
  root: ProjectDto;
  byId: Map<string, ProjectDto>;
  active: boolean;
  activeEnvironment: EnvironmentKind | null;
  onSwitch: (root: ProjectDto, environment?: EnvironmentKind) => void;
}) {
  const percent = quotaPercent(root.storageUsedBytes, root.storageQuotaBytes);
  const environments = root.environments.length ? root.environments : [{ id: root.id, environment: root.environment, cloudName: root.cloudName }];
  return (
    <Card className={cn('gap-4', active && 'border-primary/50 ring-1 ring-primary/20')}>
      <CardHeader className="gap-1.5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-semibold text-primary" aria-hidden>
            {root.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link href={`/projects/${root.id}`} className="truncate font-semibold hover:underline">
                {root.name}
              </Link>
              {active ? (
                <Badge variant="info" className="gap-1">
                  <Check className="size-3" /> Current
                </Badge>
              ) : null}
              {root.visibility === 'RESTRICTED' ? (
                <Badge variant="outline" className="gap-1">
                  <Lock className="size-3" /> Restricted
                </Badge>
              ) : null}
              {root.suspended ? <Badge variant="destructive">Suspended</Badge> : null}
            </div>
            <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{root.description || <span className="italic">No description</span>}</p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-1.5">
          <div className="min-w-0">
            <p className="text-[11px] tracking-wide text-muted-foreground uppercase">Cloud name</p>
            <p className="truncate font-mono text-sm">{root.cloudName}</p>
          </div>
          <CopyButton value={root.cloudName} variant="ghost" size="icon-xs" toastMessage="Cloud name copied" />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Storage</span>
            <span className="tabular-nums">
              {formatBytes(root.storageUsedBytes)} <span className="text-muted-foreground">/ {formatBytes(root.storageQuotaBytes)}</span>
            </span>
          </div>
          <Progress value={percent} className="h-1.5" indicatorClassName={quotaTone(percent)} aria-label={`Storage used by ${root.name}`} />
        </div>

        <div className="space-y-1.5">
          <p className="text-sm text-muted-foreground">Environments</p>
          <ul className="divide-y rounded-md border">
            {environments.map((env) => {
              const envProject = byId.get(env.id);
              const isActive = active && activeEnvironment === env.environment;
              return (
                <li key={env.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  <EnvironmentBadge environment={env.environment} short className="w-12 justify-center" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs" title={env.cloudName}>
                    {env.cloudName}
                  </span>
                  {envProject ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(envProject.storageUsedBytes)}</span> : null}
                  {isActive ? (
                    <span className="flex size-7 shrink-0 items-center justify-center text-primary" aria-label="Active environment">
                      <Check className="size-3.5" />
                    </span>
                  ) : (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Switch to ${root.name} ${ENVIRONMENT_LABELS[env.environment]}`}
                          onClick={() => onSwitch(root, env.environment)}
                        >
                          <ArrowRightLeft />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Switch to {ENVIRONMENT_LABELS[env.environment]}</TooltipContent>
                    </Tooltip>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </CardContent>
      <CardFooter className="mt-auto flex items-center justify-between gap-2 border-t pt-4">
        <span className="text-xs text-muted-foreground">Created {formatDate(root.createdAt)}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/projects/${root.id}`}>
              <Settings2 className="size-4" /> Settings
            </Link>
          </Button>
          {active ? null : (
            <Button size="sm" onClick={() => onSwitch(root)}>
              Switch to
            </Button>
          )}
        </div>
      </CardFooter>
    </Card>
  );
}
