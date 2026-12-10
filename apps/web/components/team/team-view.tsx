'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Building2, KeyRound, MailPlus, UserPlus, Users } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatNumber } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import { InvitationsTab } from './invitations-tab';
import { InviteDialog } from './invite-dialog';
import { MembersTab } from './members-tab';
import { ProjectAccessTab } from './project-access-tab';

const TABS = ['members', 'invitations', 'access'] as const;
type TeamTab = (typeof TABS)[number];

function parseTab(value: string | null): TeamTab {
  return TABS.includes(value as TeamTab) ? (value as TeamTab) : 'members';
}

export function TeamView() {
  const { organization, isLoading, error, refetch } = useWorkspace();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = parseTab(searchParams.get('tab'));
  const [inviteOpen, setInviteOpen] = useState(false);

  const setTab = (next: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    if (next !== 'access') params.delete('project');
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-9 w-80 max-w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!organization) {
    if (error) return <ErrorState error={error} onRetry={refetch} />;
    return (
      <EmptyState
        icon={Building2}
        title="You are not part of an organization"
        description="Create an organization to invite teammates, or ask an administrator to invite you to theirs."
        action={
          <Button asChild>
            <Link href="/settings?tab=organization">Create an organization</Link>
          </Button>
        }
      />
    );
  }

  const canManage = organization.permissions.includes('members:manage');

  return (
    <div key={organization.id}>
      <PageHeader
        title="Team"
        description={`Manage who can access ${organization.name}, what they can do, and per-project access.`}
        actions={
          canManage ? (
            <Button onClick={() => setInviteOpen(true)}>
              <UserPlus /> Invite member
            </Button>
          ) : undefined
        }
      />
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="members" className="px-3">
            <Users aria-hidden /> Members
            <Badge variant="muted" className="ml-0.5 px-1.5 tabular-nums">
              {formatNumber(organization.memberCount)}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="invitations" className="px-3">
            <MailPlus aria-hidden /> Invitations
          </TabsTrigger>
          <TabsTrigger value="access" className="px-3">
            <KeyRound aria-hidden /> Project access
          </TabsTrigger>
        </TabsList>
        <TabsContent value="members">
          <MembersTab organization={organization} onInvite={() => setInviteOpen(true)} />
        </TabsContent>
        <TabsContent value="invitations">
          <InvitationsTab organization={organization} onInvite={() => setInviteOpen(true)} />
        </TabsContent>
        <TabsContent value="access">
          <ProjectAccessTab organization={organization} />
        </TabsContent>
      </Tabs>
      {canManage ? <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} organization={organization} onInvited={() => setTab('invitations')} /> : null}
    </div>
  );
}
