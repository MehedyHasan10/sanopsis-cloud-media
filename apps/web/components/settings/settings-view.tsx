'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Building2, History, MonitorSmartphone, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@cloudmedia/shared';
import { PageHeader } from '@/components/common/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { LoginHistoryTab } from './login-history-tab';
import { OrganizationTab } from './organization-tab';
import { ProfileTab } from './profile-tab';
import { SecurityTab } from './security-tab';
import { SessionsTab } from './sessions-tab';

const TABS: Array<{ value: SettingsTab; label: string; icon: LucideIcon }> = [
  { value: 'profile', label: 'Profile', icon: UserRound },
  { value: 'security', label: 'Security', icon: ShieldCheck },
  { value: 'sessions', label: 'Sessions & devices', icon: MonitorSmartphone },
  { value: 'login-history', label: 'Login history', icon: History },
  { value: 'organization', label: 'Organization', icon: Building2 },
];

type SettingsTab = 'profile' | 'security' | 'sessions' | 'login-history' | 'organization';

const ALIASES: Record<string, SettingsTab> = {
  account: 'profile',
  password: 'security',
  '2fa': 'security',
  devices: 'sessions',
  history: 'login-history',
  org: 'organization',
};

function parseTab(value: string | null): SettingsTab {
  if (!value) return 'profile';
  if (TABS.some((t) => t.value === value)) return value as SettingsTab;
  return ALIASES[value] ?? 'profile';
}

function parsePositiveInt(value: string | null, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

export function SettingsView() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = parseTab(searchParams.get('tab'));
  const page = parsePositiveInt(searchParams.get('page'), 1, 100_000);
  const pageSize = parsePositiveInt(searchParams.get('pageSize'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  const replaceParams = (next: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const setTab = (value: string) => replaceParams({ tab: value, page: null, pageSize: null });

  return (
    <div>
      <PageHeader title="Settings" description="Manage your profile, security, signed-in devices and organization." />
      <Tabs value={tab} onValueChange={setTab} orientation="vertical" className="gap-6 lg:flex-row lg:items-start">
        <TabsList
          aria-label="Settings sections"
          className="h-auto w-full justify-start lg:sticky lg:top-20 lg:w-56 lg:shrink-0 lg:flex-col lg:items-stretch lg:gap-0.5 lg:bg-transparent lg:p-0"
        >
          {TABS.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-8 flex-none px-3 lg:h-9 lg:w-full lg:justify-start lg:font-normal lg:text-muted-foreground lg:hover:bg-muted lg:hover:text-foreground lg:data-[state=active]:bg-muted lg:data-[state=active]:font-medium lg:data-[state=active]:text-foreground lg:data-[state=active]:shadow-none"
            >
              <Icon aria-hidden /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-w-0 flex-1">
          {!user ? (
            <div className="space-y-4">
              <Skeleton className="h-56 w-full rounded-xl" />
              <Skeleton className="h-40 w-full rounded-xl" />
            </div>
          ) : (
            <>
              <TabsContent value="profile">
                <ProfileTab key={user.id} user={user} />
              </TabsContent>
              <TabsContent value="security">
                <SecurityTab user={user} />
              </TabsContent>
              <TabsContent value="sessions">
                <SessionsTab />
              </TabsContent>
              <TabsContent value="login-history">
                <LoginHistoryTab
                  page={page}
                  pageSize={pageSize}
                  onPageChange={(p) => replaceParams({ page: String(p) })}
                  onPageSizeChange={(size) => replaceParams({ pageSize: String(size), page: null })}
                />
              </TabsContent>
              <TabsContent value="organization">
                <OrganizationTab />
              </TabsContent>
            </>
          )}
        </div>
      </Tabs>
    </div>
  );
}
