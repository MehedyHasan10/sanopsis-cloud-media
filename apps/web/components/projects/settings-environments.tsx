'use client';

import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { ArrowRightLeft, Check, Info, Plus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import type { EnvironmentKind, ProjectDto } from '@cloudmedia/shared';
import { ENVIRONMENT_LABELS, EnvironmentBadge } from '@/components/common/badges';
import { CopyButton } from '@/components/common/copy-button';
import { useApplyProject } from '@/components/projects/project-api';
import { useSwitchProject } from '@/components/projects/use-switch-project';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { formatBytes } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

const OPTIONAL: Array<{ environment: Extract<EnvironmentKind, 'STAGING' | 'DEVELOPMENT'>; description: string }> = [
  { environment: 'STAGING', description: 'Pre-release testing with production-like settings.' },
  { environment: 'DEVELOPMENT', description: 'Local development and experiments, isolated from real users.' },
];

export function EnvironmentsSection({ project }: { project: ProjectDto }) {
  const ws = useWorkspace();
  const switchProject = useSwitchProject();
  const apply = useApplyProject();
  const isRoot = project.parentId === null;
  const rootId = project.parentId ?? project.id;
  const canUpdate = project.permissions.includes('project:update');
  const inActiveOrg = ws.organization?.id === project.organizationId;
  const byId = new Map(ws.projects.map((p) => [p.id, p]));
  const environments = project.environments.length
    ? project.environments
    : [{ id: project.id, environment: project.environment, cloudName: project.cloudName }];
  const missing = OPTIONAL.filter((o) => !environments.some((e) => e.environment === o.environment));

  const add = useMutation({
    mutationFn: (environment: EnvironmentKind) => api.post<ProjectDto>(`/projects/${project.id}/environments`, { environment }),
    onSuccess: async (child) => {
      await apply(child);
      toast.success(`${ENVIRONMENT_LABELS[child.environment]} environment created`, { description: `Cloud name: ${child.cloudName}` });
    },
    onError: (err) => toastError(err),
  });

  return (
    <div className="space-y-6">
      {!isRoot ? (
        <Alert variant="info">
          <Info />
          <AlertDescription>
            <span>
              This is the {ENVIRONMENT_LABELS[project.environment].toLowerCase()} environment of the project. Environments are added from the production
              project.{' '}
              <Link href={`/projects/${rootId}?tab=environments`} className="font-medium text-foreground underline underline-offset-4">
                Open production settings
              </Link>
            </span>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Environments</CardTitle>
          <CardDescription>
            Each environment is an independent media library with its own cloud name, assets, API keys, webhooks, presets and usage. Settings are
            copied from production when an environment is created.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Environment</TableHead>
                <TableHead>Cloud name</TableHead>
                <TableHead className="text-right">Storage</TableHead>
                <TableHead className="pr-6 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {environments.map((env) => {
                const envProject = byId.get(env.id);
                const active = ws.projectId === env.id;
                return (
                  <TableRow key={env.id}>
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-2">
                        <EnvironmentBadge environment={env.environment} />
                        {active ? (
                          <span className="inline-flex items-center gap-1 text-xs text-primary">
                            <Check className="size-3.5" /> Active
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <code className="font-mono text-xs">{env.cloudName}</code>
                        <CopyButton value={env.cloudName} variant="ghost" size="icon-xs" toastMessage="Cloud name copied" />
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{envProject ? formatBytes(envProject.storageUsedBytes) : '—'}</TableCell>
                    <TableCell className="pr-6">
                      <div className="flex justify-end gap-2">
                        {env.id === project.id ? (
                          <span className="px-2 text-xs text-muted-foreground">Viewing</span>
                        ) : (
                          <Button variant="outline" size="sm" asChild>
                            <Link href={`/projects/${env.id}`}>
                              <Settings2 className="size-4" /> Settings
                            </Link>
                          </Button>
                        )}
                        {inActiveOrg && !active ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              switchProject(rootId, env.environment);
                              toast.success(`Switched to ${ENVIRONMENT_LABELS[env.environment]}`);
                            }}
                          >
                            <ArrowRightLeft className="size-4" /> Switch
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {isRoot && canUpdate && missing.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add an environment</CardTitle>
            <CardDescription>A new cloud name is allocated automatically (for example {project.cloudName}-staging).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {missing.map(({ environment, description }) => (
              <div key={environment} className="flex items-start justify-between gap-3 rounded-lg border p-4">
                <div className="space-y-1">
                  <EnvironmentBadge environment={environment} />
                  <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  loading={add.isPending && add.variables === environment}
                  disabled={add.isPending}
                  onClick={() => add.mutate(environment)}
                >
                  {add.isPending && add.variables === environment ? null : <Plus className="size-4" />}
                  Add
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
