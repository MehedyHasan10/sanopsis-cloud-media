'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { ENVIRONMENT_LABELS } from '@/components/common/badges';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';

export function DangerZoneSection({ project }: { project: ProjectDto }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const canDelete = project.permissions.includes('project:delete');
  const isRoot = project.parentId === null;
  const children = project.environments.filter((e) => e.id !== project.id);
  const label = isRoot ? 'project' : `${ENVIRONMENT_LABELS[project.environment].toLowerCase()} environment`;

  const remove = async () => {
    try {
      await api.delete(`/projects/${project.id}`);
    } catch (err) {
      toastError(err);
      throw err;
    }
    queryClient.removeQueries({ queryKey: qk.projects.detail(project.id) });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: qk.projects.all }),
      queryClient.invalidateQueries({ queryKey: qk.organizations.all }),
    ]);
    toast.success(`${project.name} ${isRoot ? '' : `(${ENVIRONMENT_LABELS[project.environment]}) `}deleted`, {
      description: 'Assets are being purged in the background.',
    });
    router.push(isRoot ? '/projects' : `/projects/${project.parentId}?tab=environments`);
  };

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-destructive">Danger zone</CardTitle>
        <CardDescription>Irreversible actions. Proceed with care.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4 rounded-lg border border-destructive/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="font-medium">Delete this {label}</p>
            <p className="text-sm text-muted-foreground">
              {isRoot && children.length > 0
                ? `Deletes ${project.name} together with its ${children.map((c) => ENVIRONMENT_LABELS[c.environment].toLowerCase()).join(' and ')} environment${children.length > 1 ? 's' : ''}. `
                : `Deletes ${project.name}${isRoot ? '' : ` (${ENVIRONMENT_LABELS[project.environment]})`}. `}
              All API keys are revoked, delivery URLs stop working and every asset is purged permanently.
            </p>
            {!canDelete ? <p className="text-xs text-muted-foreground">Your role does not allow deleting projects.</p> : null}
          </div>
          <Button variant="destructive" disabled={!canDelete} onClick={() => setOpen(true)} className="shrink-0">
            Delete {label}
          </Button>
        </div>
      </CardContent>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${project.name}?`}
        description={`This permanently deletes the ${label}${isRoot && children.length ? ' and all of its environments' : ''}, revokes its API keys and purges every asset. This cannot be undone.`}
        confirmLabel={`Delete ${label}`}
        confirmText={project.name}
        onConfirm={remove}
      />
    </Card>
  );
}
