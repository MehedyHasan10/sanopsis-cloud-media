import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectSettingsView } from '@/components/projects/project-settings-view';

export const metadata: Metadata = { title: 'Project settings' };

export default async function ProjectSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <ProjectSettingsView projectId={id} />
    </Suspense>
  );
}
