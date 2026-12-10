'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { FolderKanban, Lock } from 'lucide-react';
import type { Permission, ProjectDto } from '@cloudmedia/shared';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/lib/workspace';

/**
 * Renders children only when a project is selected (and, optionally, the user holds `permission`
 * on it). Otherwise shows loading, error, "create a project" or "no access" states.
 */
export function RequireProject({
  children,
  permission,
}: {
  children: (ctx: { projectId: string; project: ProjectDto }) => ReactNode;
  permission?: Permission;
}) {
  const ws = useWorkspace();
  if (ws.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (ws.error) return <ErrorState error={ws.error} onRetry={ws.refetch} />;
  if (!ws.activeProject || !ws.projectId) {
    return (
      <EmptyState
        icon={FolderKanban}
        title="No project selected"
        description={
          ws.organization
            ? 'Create a project in this organization to start uploading and delivering media.'
            : 'Create an organization and a project to get started.'
        }
        action={
          <Button asChild>
            <Link href="/projects">Go to projects</Link>
          </Button>
        }
      />
    );
  }
  if (permission && !ws.can(permission)) {
    return (
      <EmptyState
        icon={Lock}
        title="You don't have access to this section"
        description={`Your role in ${ws.activeProject.name} does not include the “${permission}” permission. Ask an organization owner or administrator for access.`}
      />
    );
  }
  return <>{children({ projectId: ws.projectId, project: ws.activeProject })}</>;
}
