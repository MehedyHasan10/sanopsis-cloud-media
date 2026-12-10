'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { KeyRound, RotateCcw, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { useApplyProject } from '@/components/projects/project-api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { useWorkspace } from '@/lib/workspace';

export function SecuritySection({ project }: { project: ProjectDto }) {
  const { projectId } = useWorkspace();
  const apply = useApplyProject();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const canUpdate = project.permissions.includes('project:update');
  const isActive = projectId === project.id;

  const rotate = useMutation({
    mutationFn: () => api.post<ProjectDto>(`/projects/${project.id}/rotate-signing-key`),
    onSuccess: async (updated) => {
      await apply(updated);
      toast.success('Signing key rotated', { description: 'Every previously issued signed URL is now invalid.' });
    },
    onError: (err) => toastError(err),
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <RotateCcw className="size-5 text-muted-foreground" aria-hidden /> URL signing key
          </CardTitle>
          <CardDescription>
            The platform signs delivery URLs it issues (signed URLs for assets with Signed or Private access, dashboard previews and video
            streaming tokens) with a per-project key. Rotate it if signed URLs were leaked: every URL signed by the platform stops working
            immediately and has to be issued again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            URLs signed with an API secret (<span className="font-mono">&amp;key=&lt;api_key&gt;</span>) are not affected — rotate or revoke the API key
            instead.
          </p>
        </CardContent>
        <CardFooter className="justify-end border-t">
          <Button variant="destructive" disabled={!canUpdate} onClick={() => setConfirmOpen(true)}>
            Rotate signing key
          </Button>
        </CardFooter>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4 text-muted-foreground" aria-hidden /> API keys
            </CardTitle>
            <CardDescription>Server-to-server credentials with scopes, IP allowlists, rate limits and rotation.</CardDescription>
          </CardHeader>
          <CardFooter>
            {isActive ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/api-keys">Manage API keys</Link>
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Switch to this project to manage its API keys.</p>
            )}
          </CardFooter>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Webhook className="size-4 text-muted-foreground" aria-hidden /> Webhooks
            </CardTitle>
            <CardDescription>Signed event notifications sent to your endpoints.</CardDescription>
          </CardHeader>
          <CardFooter>
            {isActive ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/webhooks">Manage webhooks</Link>
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Switch to this project to manage its webhooks.</p>
            )}
          </CardFooter>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Rotate the URL signing key?"
        description={`Every signed delivery URL, preview URL and streaming token issued by the platform for ${project.name} will be rejected from now on. This cannot be undone.`}
        confirmLabel="Rotate key"
        onConfirm={() => rotate.mutateAsync()}
      />
    </div>
  );
}
