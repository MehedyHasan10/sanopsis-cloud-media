'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { BookOpenCheck, FolderKanban, Info, KeyRound } from 'lucide-react';
import { EnvironmentBadge } from '@/components/common/badges';
import { PageHeader } from '@/components/common/page-header';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useConfig } from '@/lib/config';
import { useWorkspace } from '@/lib/workspace';
import { DocsContent } from './docs-content';
import { buildDocsValues } from './docs-values';

/** In-app documentation: examples use the selected project's cloud name, id and delivery URL. */
export function DevelopersView() {
  const config = useConfig();
  const { activeProject, project, isLoading } = useWorkspace();
  const values = useMemo(() => buildDocsValues(config, { project: activeProject, inApp: true }), [config, activeProject]);

  return (
    <div>
      <PageHeader
        title="Developer Documentation"
        description="Guides and reference for the REST API, uploads, transformations, delivery URLs and webhooks."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/api-keys">
                <KeyRound aria-hidden />
                API keys
              </Link>
            </Button>
            <Button asChild size="sm">
              <a href={values.links.apiReference} target="_blank" rel="noreferrer">
                <BookOpenCheck aria-hidden />
                API reference
              </a>
            </Button>
          </>
        }
      />

      <div className="mb-8">
        {activeProject ? (
          <Alert variant="info">
            <Info aria-hidden />
            <AlertTitle className="flex flex-wrap items-center gap-2">
              Examples use {project && project.id !== activeProject.id ? `${project.name} · ` : ''}
              {activeProject.name}
              <EnvironmentBadge environment={activeProject.environment} />
            </AlertTitle>
            <AlertDescription>
              <p>
                Cloud name <code className="font-mono text-foreground">{activeProject.cloudName}</code>, project ID{' '}
                <code className="font-mono break-all text-foreground">{activeProject.id}</code> and delivery base{' '}
                <code className="font-mono break-all text-foreground">{values.deliveryBase}</code> are filled in. Secrets always appear as{' '}
                <code className="font-mono text-foreground">{'<api_key>'}</code> / <code className="font-mono text-foreground">{'<api_secret>'}</code>.
                Switch project or environment in the header to update the examples.
              </p>
            </AlertDescription>
          </Alert>
        ) : isLoading ? (
          <Skeleton className="h-[74px] w-full rounded-lg" />
        ) : (
          <Alert>
            <FolderKanban aria-hidden />
            <AlertTitle>No project selected</AlertTitle>
            <AlertDescription>
              <p>
                Examples use variables such as <code className="font-mono text-foreground">{'<cloud_name>'}</code>. Select or{' '}
                <Link href="/projects" className="font-medium text-primary underline-offset-4 hover:underline">
                  create a project
                </Link>{' '}
                to see examples with your own values.
              </p>
            </AlertDescription>
          </Alert>
        )}
      </div>

      <DocsContent values={values} layout="shell" />
    </div>
  );
}
