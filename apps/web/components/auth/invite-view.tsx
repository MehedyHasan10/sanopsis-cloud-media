'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, CalendarClock, Link2Off, LogOut, Mail, MailQuestion, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';
import { ROLE_LABELS, type OrganizationDto } from '@cloudmedia/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { InvitationPreview } from '@/lib/api-contract-extensions';
import { api, isApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { authHref } from './site-links';

function DetailRow({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="truncate text-sm font-medium">{children}</dd>
      </div>
    </div>
  );
}

export function InviteView() {
  const params = useSearchParams();
  const token = params.get('token')?.trim() ?? '';
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, user, logout } = useAuth();

  const preview = useQuery({
    queryKey: ['invitations', 'preview', token],
    queryFn: ({ signal }) => api.post<InvitationPreview>('/invitations/preview', { token }, { auth: false, signal }),
    enabled: !!token,
    retry: false,
    staleTime: 60_000,
  });

  const accept = useMutation({
    mutationFn: () => api.post<OrganizationDto>('/invitations/accept', { token }),
    onSuccess: async (organization) => {
      toast.success(`You joined ${organization.name}`);
      await queryClient.invalidateQueries({ queryKey: qk.organizations.all });
      router.replace('/overview');
    },
  });

  const signOut = useMutation({ mutationFn: () => logout() });

  if (!token) {
    return (
      <AuthCard
        icon={MailQuestion}
        tone="warning"
        title="Invitation link incomplete"
        description="This page needs the token from your invitation email. Open the link directly from the email, or ask the person who invited you to send a new invitation."
      >
        <Button asChild variant="outline" className="w-full">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </AuthCard>
    );
  }

  if (preview.isPending) {
    return (
      <AuthCard title="Loading invitation" description="Checking your invitation…">
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </AuthCard>
    );
  }

  if (preview.isError) {
    const notFound = isApiError(preview.error) && preview.error.status === 404;
    return (
      <AuthCard
        icon={Link2Off}
        tone="destructive"
        title={notFound ? 'Invitation unavailable' : 'Could not load the invitation'}
        description={
          notFound
            ? 'This invitation is invalid, was revoked, has already been accepted or has expired. Ask an organization administrator to send a new one.'
            : 'Something went wrong while checking the invitation.'
        }
      >
        <div className="space-y-4">
          <AuthErrorAlert error={preview.error} />
          {!notFound ? (
            <Button type="button" variant="outline" className="w-full" onClick={() => void preview.refetch()}>
              Try again
            </Button>
          ) : (
            <Button asChild variant="outline" className="w-full">
              <Link href={status === 'authenticated' ? '/overview' : '/login'}>{status === 'authenticated' ? 'Go to dashboard' : 'Go to sign in'}</Link>
            </Button>
          )}
        </div>
      </AuthCard>
    );
  }

  const invitation = preview.data;
  const next = `/invite?token=${encodeURIComponent(token)}`;
  const signedIn = status === 'authenticated' && !!user;
  const emailMismatch = signedIn && user.email.toLowerCase() !== invitation.email.toLowerCase();
  const forbidden = isApiError(accept.error) && accept.error.status === 403;

  return (
    <AuthCard
      icon={Building2}
      title={
        <>
          Join <span className="text-primary">{invitation.organization}</span>
        </>
      }
      description="You have been invited to collaborate on media, projects and integrations."
    >
      <dl className="divide-y rounded-lg border px-4">
        <DetailRow icon={Building2} label="Organization">
          {invitation.organization}
        </DetailRow>
        <DetailRow icon={Mail} label="Invited email">
          {invitation.email}
        </DetailRow>
        <DetailRow icon={ShieldCheck} label="Role">
          {ROLE_LABELS[invitation.role] ?? invitation.role}
        </DetailRow>
        <DetailRow icon={CalendarClock} label="Expires">
          <span title={formatDateTime(invitation.expiresAt)}>
            {formatDateTime(invitation.expiresAt)} <span className="font-normal text-muted-foreground">({formatRelative(invitation.expiresAt)})</span>
          </span>
        </DetailRow>
      </dl>

      <div className="mt-6 space-y-3">
        {status === 'loading' ? (
          <Skeleton className="h-9 w-full" />
        ) : signedIn ? (
          <>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <UserRound className="size-4 shrink-0" aria-hidden />
              <span className="truncate">
                Signed in as <span className="font-medium text-foreground">{user.email}</span>
              </span>
            </p>
            {emailMismatch || forbidden ? (
              <Alert variant="warning">
                <Mail aria-hidden />
                <AlertTitle>Different account</AlertTitle>
                <AlertDescription>
                  <p>
                    {forbidden && accept.error
                      ? accept.error.message
                      : `This invitation was sent to ${invitation.email}. Sign out and sign in with that account to accept it.`}
                  </p>
                </AlertDescription>
              </Alert>
            ) : null}
            {!forbidden ? <AuthErrorAlert error={accept.error} /> : null}
            <Button type="button" className="w-full" loading={accept.isPending} disabled={signOut.isPending} onClick={() => accept.mutate()}>
              Accept invitation
            </Button>
            <Button type="button" variant="outline" className="w-full" loading={signOut.isPending} onClick={() => signOut.mutate()}>
              {!signOut.isPending ? <LogOut aria-hidden /> : null}
              Sign out{emailMismatch || forbidden ? ` and switch to ${invitation.email}` : ''}
            </Button>
          </>
        ) : (
          <>
            <Button asChild className="w-full">
              <Link href={authHref('/login', { next, email: invitation.email })}>Sign in to accept</Link>
            </Button>
            <Button asChild variant="outline" className="w-full">
              <Link href={authHref('/register', { next, email: invitation.email })}>Create an account</Link>
            </Button>
            <p className="text-center text-xs text-muted-foreground">Use {invitation.email} so the invitation matches your account.</p>
          </>
        )}
      </div>
    </AuthCard>
  );
}
