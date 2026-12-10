'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { KeyRound, ScrollText, Terminal } from 'lucide-react';
import { ApiConsole } from '@/components/api-keys/api-console';
import { KeysTab } from '@/components/api-keys/keys-tab';
import { RequestLogsTab } from '@/components/api-keys/request-logs-tab';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApiDocsUrl } from '@/lib/config';

const TABS = ['keys', 'logs', 'console'] as const;
type TabId = (typeof TABS)[number];

export function ApiKeysView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const docsUrl = useApiDocsUrl();
  const requested = searchParams.get('tab');
  const tab: TabId = (TABS as readonly string[]).includes(requested ?? '') ? (requested as TabId) : 'keys';

  const setTab = (next: string) => {
    // Tab-specific filters (request log) are dropped when switching tabs.
    const params = new URLSearchParams();
    if (next !== 'keys') params.set('tab', next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <RequireProject>
      {({ projectId, project }) => (
        <div>
          <PageHeader
            title="API keys"
            description={
              <>
                Credentials, request logs and an interactive console for {project.name}.{' '}
                <a href={docsUrl} target="_blank" rel="noreferrer" className="font-medium text-foreground underline underline-offset-4">
                  API reference
                </a>
              </>
            }
          />
          <Tabs value={tab} onValueChange={setTab} className="gap-6">
            <TabsList>
              <TabsTrigger value="keys">
                <KeyRound className="size-4" aria-hidden /> Keys
              </TabsTrigger>
              <TabsTrigger value="logs">
                <ScrollText className="size-4" aria-hidden /> Request logs
              </TabsTrigger>
              <TabsTrigger value="console">
                <Terminal className="size-4" aria-hidden /> API console
              </TabsTrigger>
            </TabsList>
            <TabsContent value="keys">
              <KeysTab key={projectId} projectId={projectId} project={project} />
            </TabsContent>
            <TabsContent value="logs">
              <RequestLogsTab key={projectId} projectId={projectId} project={project} />
            </TabsContent>
            <TabsContent value="console">
              <ApiConsole key={projectId} projectId={projectId} project={project} />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </RequireProject>
  );
}
