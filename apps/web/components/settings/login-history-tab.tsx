'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, History, KeyRound, XCircle } from 'lucide-react';
import type { LoginEventDto, Paginated } from '@cloudmedia/shared';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PaginationBar } from '@/components/common/pagination-bar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { describeUserAgent } from './user-agent';

const REASONS: Record<string, string> = {
  ok: 'Signed in',
  mfa_challenge: 'Password accepted, 2FA requested',
  mfa_failed: 'Wrong two-factor code',
  invalid_password: 'Wrong password',
  unknown_account: 'Unknown account',
  locked: 'Account temporarily locked',
  suspended: 'Account suspended',
  email_not_verified: 'Email not verified',
};

export function humanizeReason(reason: string): string {
  if (REASONS[reason]) return REASONS[reason];
  const text = reason.replace(/[_-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}

function ResultBadge({ event }: { event: LoginEventDto }) {
  if (!event.success) {
    return (
      <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive">
        <XCircle aria-hidden /> Failed
      </Badge>
    );
  }
  if (event.reason === 'mfa_challenge') {
    return (
      <Badge variant="outline" className="border-info/40 bg-info/10 text-info">
        <KeyRound aria-hidden /> 2FA step
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
      <CheckCircle2 aria-hidden /> Success
    </Badge>
  );
}

export function LoginHistoryTab({
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  const query = useQuery({
    queryKey: qk.account.loginHistory(page, pageSize),
    queryFn: ({ signal }) => api.get<Paginated<LoginEventDto>>('/account/login-history', { query: { page, pageSize }, signal }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Login history</CardTitle>
        <CardDescription>Every sign-in attempt for your account, newest first. Failed attempts you don&apos;t recognise may mean someone knows your email — consider enabling two-factor authentication.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {query.isLoading ? (
          <div className="divide-y">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 px-6 py-3">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="ml-auto h-4 w-28" />
              </div>
            ))}
          </div>
        ) : query.isError && !data ? (
          <div className="px-6">
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          </div>
        ) : !data || data.total === 0 ? (
          <div className="px-6">
            <EmptyState icon={History} title="No sign-in activity yet" description="Sign-in attempts for your account will be listed here." />
          </div>
        ) : (
          <>
            <div className={cn('transition-opacity', query.isPlaceholderData && 'opacity-60')}>
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Time</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead>IP address</TableHead>
                    <TableHead className="pr-6">Device</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell className="pl-6">
                        <span className="block tabular-nums">{formatDateTime(event.createdAt)}</span>
                        <span className="block text-xs text-muted-foreground">{formatRelative(event.createdAt)}</span>
                      </TableCell>
                      <TableCell>
                        <ResultBadge event={event} />
                      </TableCell>
                      <TableCell className={cn(!event.success && 'text-destructive')}>{humanizeReason(event.reason)}</TableCell>
                      <TableCell className="font-mono text-xs">{event.ip ?? '—'}</TableCell>
                      <TableCell className="pr-6">
                        <span className="block">{describeUserAgent(event.userAgent)}</span>
                        {event.userAgent ? (
                          <span className="block max-w-72 truncate text-xs text-muted-foreground" title={event.userAgent}>
                            {event.userAgent}
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {query.isError ? (
              <div className="px-6 pt-2">
                <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
              </div>
            ) : null}
            <div className="border-t px-6">
              <PaginationBar
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                totalPages={data.totalPages}
                onPageChange={onPageChange}
                onPageSizeChange={onPageSizeChange}
                disabled={query.isFetching}
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
