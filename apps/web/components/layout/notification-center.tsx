'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Bell, CheckCheck, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationDto } from '@cloudmedia/shared';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { NotificationList, NotificationsReadResult } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatRelative } from '@/lib/utils';

const SEVERITY_ICON = {
  info: { icon: Info, className: 'text-info' },
  success: { icon: CircleCheck, className: 'text-success' },
  warning: { icon: TriangleAlert, className: 'text-warning' },
  error: { icon: CircleAlert, className: 'text-destructive' },
} as const;

export function NotificationCenter() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const params = { page: 1, pageSize: 30, unread: filter === 'unread' ? true : undefined };

  const query = useQuery({
    queryKey: qk.notifications.list(params),
    queryFn: () => api.get<NotificationList>('/notifications', { query: params }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const unread = query.data?.unreadCount ?? 0;

  const markRead = useMutation({
    mutationFn: (body: { ids: string[] } | { all: true }) => api.post<NotificationsReadResult>('/notifications/read', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.notifications.all }),
    onError: (err) => toastError(err),
  });

  const openNotification = (n: NotificationDto) => {
    if (!n.readAt) markRead.mutate({ ids: [n.id] });
    if (n.link) {
      setOpen(false);
      if (/^https?:\/\//.test(n.link)) window.open(n.link, '_blank', 'noopener,noreferrer');
      else router.push(n.link);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell className="size-4" />
          {unread > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground tabular-nums">
              {unread > 99 ? '99+' : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-1rem))] p-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          <div className="flex items-center gap-1">
            <Tabs value={filter} onValueChange={(v) => setFilter(v as 'all' | 'unread')}>
              <TabsList className="h-7">
                <TabsTrigger value="all" className="px-2 text-xs">
                  All
                </TabsTrigger>
                <TabsTrigger value="unread" className="px-2 text-xs">
                  Unread
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Mark all as read"
              disabled={unread === 0 || markRead.isPending}
              onClick={() => markRead.mutate({ all: true })}
            >
              <CheckCheck className="size-4" />
            </Button>
          </div>
        </div>
        <ScrollArea className="max-h-[420px]">
          {query.isLoading ? (
            <div className="space-y-3 p-3">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : query.isError ? (
            <div className="p-3">
              <ErrorState compact error={query.error} onRetry={() => query.refetch()} />
            </div>
          ) : !query.data?.items.length ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <Bell className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">{filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}</p>
              <p className="text-xs text-muted-foreground">Upload results, quota warnings and security events appear here.</p>
            </div>
          ) : (
            <ul className="divide-y" aria-live="polite">
              {query.data.items.map((n) => {
                const sev = SEVERITY_ICON[n.severity] ?? SEVERITY_ICON.info;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openNotification(n)}
                      className={cn('flex w-full gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted', !n.readAt && 'bg-accent/40')}
                    >
                      <sev.icon className={cn('mt-0.5 size-4 shrink-0', sev.className)} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn('text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
                          {!n.readAt ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" /> : null}
                        </span>
                        {n.body ? <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span> : null}
                        <span className="text-[11px] text-muted-foreground">{formatRelative(n.createdAt)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
