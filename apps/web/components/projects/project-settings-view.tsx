'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Globe, HardDrive, Layers, Lock, Settings2, ShieldCheck, TriangleAlert, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { ENVIRONMENT_LABELS, EnvironmentBadge } from '@/components/common/badges';
import { CopyButton } from '@/components/common/copy-button';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { DangerZoneSection } from '@/components/projects/settings-danger';
import { DeliverySection } from '@/components/projects/settings-delivery';
import { EnvironmentsSection } from '@/components/projects/settings-environments';
import { GeneralSection } from '@/components/projects/settings-general';
import { MembersSection } from '@/components/projects/settings-members';
import { SecuritySection } from '@/components/projects/settings-security';
import { UploadStorageSection } from '@/components/projects/settings-upload';
import { useSwitchProject } from '@/components/projects/use-switch-project';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { useWorkspace } from '@/lib/workspace';

const TABS = [
  { id: 'general', label: 'General', icon: Settings2 },
  { id: 'upload', label: 'Upload & storage', icon: HardDrive },
  { id: 'environments', label: 'Environments', icon: Layers },
  { id: 'delivery', label: 'Delivery & domain', icon: Globe },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'members', label: 'Members', icon: Users },
  { id: 'danger', label: 'Danger zone', icon: TriangleAlert },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function ProjectSettingsView({ projectId }: { projectId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ws = useWorkspace();
  const switchProject = useSwitchProject();

  const requested = searchParams.get('tab');
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'general';
  const setTab = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'general') params.delete('tab');
    else params.set('tab', next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const query = useQuery({
    queryKey: qk.projects.detail(projectId),
    queryFn: ({ signal }) => api.get<ProjectDto>(`/projects/${projectId}`, { signal }),
  });

  if (query.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-5 w-32" />
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-9 w-full max-w-2xl" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const project = query.data;
  const rootId = project.parentId ?? project.id;
  const inActiveOrg = ws.organization?.id === project.organizationId;
  const isActive = ws.projectId === project.id;
  const canUpdate = project.permissions.includes('project:update');

  return (
    <div>
      <BackLink />
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{project.name}</span>
            <EnvironmentBadge environment={project.environment} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              Cloud name <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{project.cloudName}</code>
              <CopyButton value={project.cloudName} variant="ghost" size="icon-xs" toastMessage="Cloud name copied" />
            </span>
            {project.visibility === 'RESTRICTED' ? (
              <Badge variant="outline" className="gap-1">
                <Lock className="size-3" /> Restricted
              </Badge>
            ) : null}
            {project.suspended ? <Badge variant="destructive">Suspended</Badge> : null}
            {!canUpdate ? <Badge variant="muted">Read-only</Badge> : null}
          </span>
        }
        actions={
          isActive ? (
            <Badge variant="info" className="h-8 gap-1 px-3">
              <Check className="size-3.5" /> Current project
            </Badge>
          ) : inActiveOrg ? (
            <Button
              onClick={() => {
                switchProject(rootId, project.environment);
                toast.success(`Switched to ${project.name} · ${ENVIRONMENT_LABELS[project.environment]}`);
              }}
            >
              Switch to this project
            </Button>
          ) : null
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="gap-6">
        <TabsList className="w-full justify-start sm:w-fit">
          {TABS.map(({ id, label, icon: Icon }) => (
            <TabsTrigger key={id} value={id} className="flex-none">
              <Icon className="size-4" aria-hidden />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="general">
          <GeneralSection project={project} />
        </TabsContent>
        <TabsContent value="upload">
          <UploadStorageSection project={project} />
        </TabsContent>
        <TabsContent value="environments">
          <EnvironmentsSection project={project} />
        </TabsContent>
        <TabsContent value="delivery">
          <DeliverySection project={project} />
        </TabsContent>
        <TabsContent value="security">
          <SecuritySection project={project} />
        </TabsContent>
        <TabsContent value="members">
          <MembersSection project={project} />
        </TabsContent>
        <TabsContent value="danger">
          <DangerZoneSection project={project} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/projects" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" aria-hidden /> All projects
    </Link>
  );
}
