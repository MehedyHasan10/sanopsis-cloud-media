'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BadgeCheck, Clock, Globe, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectDto } from '@cloudmedia/shared';
import { CodeBlock } from '@/components/common/code-block';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { useApplyProject } from '@/components/projects/project-api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import { useConfig } from '@/lib/config';
import { errorMessage, toastError } from '@/lib/errors';

/** Same rule as the server (projects.service.ts). */
const DOMAIN_PATTERN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalizeDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function DeliverySection({ project }: { project: ProjectDto }) {
  const { mediaUrl, apiUrl, webUrl } = useConfig();
  const apply = useApplyProject();
  const canUpdate = project.permissions.includes('project:update');
  const mediaHost = hostOf(mediaUrl);
  const reserved = new Set([hostOf(mediaUrl), hostOf(apiUrl), hostOf(webUrl)]);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const setDomain = useMutation({
    mutationFn: (domain: string | null) => api.put<ProjectDto>(`/projects/${project.id}/domain`, { domain }),
    onSuccess: async (updated) => {
      await apply(updated);
      setEditing(false);
      setDraft('');
      setVerifyError(null);
      toast.success(updated.customDomain ? `Custom domain set to ${updated.customDomain}` : 'Custom domain removed');
    },
    onError: (err) => toastError(err),
  });

  const verify = useMutation({
    mutationFn: () => api.post<ProjectDto>(`/projects/${project.id}/domain/verify`),
    onSuccess: async (updated) => {
      await apply(updated);
      setVerifyError(null);
      toast.success(`${updated.customDomain} verified`, { description: 'Media is now served from your domain.' });
    },
    onError: (err) => {
      setVerifyError(errorMessage(err));
      toastError(err);
    },
  });

  const submitDomain = () => {
    const domain = normalizeDomain(draft);
    if (!DOMAIN_PATTERN.test(domain)) {
      setDraftError('Enter a valid domain name such as img.example.com');
      return;
    }
    if (reserved.has(domain)) {
      setDraftError('This domain is used by the platform itself');
      return;
    }
    setDraftError(null);
    setDomain.mutate(domain);
  };

  const exampleUrl = `${project.deliveryBaseUrl}/images/w_800,c_limit,f_auto/<public_id>.jpg`;
  const domain = project.customDomain;
  const showForm = canUpdate && (editing || !domain);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Delivery URL</CardTitle>
          <CardDescription>Base address of every asset delivered from this environment.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label>Base URL</Label>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md border bg-muted px-3 py-2 font-mono text-sm">{project.deliveryBaseUrl}</code>
              <CopyButton value={project.deliveryBaseUrl} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>URL format</Label>
            <CodeBlock code={`${project.deliveryBaseUrl}/{images|videos|audio|documents|files}/{transformation?}/{v<version>?}/{public_id}.{ext}`} />
          </div>
          <div className="space-y-1.5">
            <Label>Example (800 px wide, best format for the browser)</Label>
            <CodeBlock code={exampleUrl} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe className="size-5 text-muted-foreground" aria-hidden /> Custom domain
          </CardTitle>
          <CardDescription>
            Serve this environment&apos;s media from your own hostname (for example img.example.com). Once verified, the domain replaces{' '}
            <span className="font-mono">{mediaHost}/{project.cloudName}</span> in delivery URLs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {domain ? (
            <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-sm font-medium">{domain}</span>
                {project.customDomainVerified ? (
                  <Badge variant="success" className="gap-1">
                    <BadgeCheck className="size-3" /> Verified
                  </Badge>
                ) : (
                  <Badge variant="warning" className="gap-1">
                    <Clock className="size-3" /> Pending verification
                  </Badge>
                )}
              </div>
              {canUpdate ? (
                <div className="flex flex-wrap gap-2">
                  {!project.customDomainVerified ? (
                    <Button size="sm" onClick={() => verify.mutate()} loading={verify.isPending}>
                      {verify.isPending ? null : <RefreshCw className="size-4" />}
                      Verify
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDraft(domain);
                      setDraftError(null);
                      setEditing(true);
                    }}
                  >
                    <Pencil className="size-4" /> Change
                  </Button>
                  <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setRemoveOpen(true)}>
                    <Trash2 className="size-4" /> Remove
                  </Button>
                </div>
              ) : null}
            </div>
          ) : !canUpdate ? (
            <p className="text-sm text-muted-foreground">No custom domain is configured.</p>
          ) : null}

          {showForm ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                submitDomain();
              }}
              noValidate
            >
              <Label htmlFor="custom-domain">{domain ? 'New domain' : 'Domain'}</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="custom-domain"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (draftError) setDraftError(null);
                  }}
                  placeholder="img.example.com"
                  className="font-mono sm:max-w-sm"
                  aria-invalid={draftError ? true : undefined}
                  autoComplete="off"
                  spellCheck={false}
                />
                <div className="flex gap-2">
                  <Button type="submit" loading={setDomain.isPending} disabled={!draft.trim()}>
                    {domain ? 'Save domain' : 'Add domain'}
                  </Button>
                  {domain ? (
                    <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  ) : null}
                </div>
              </div>
              {draftError ? <p className="text-sm text-destructive">{draftError}</p> : null}
              {domain ? <p className="text-xs text-muted-foreground">Changing the domain requires verifying the new domain again.</p> : null}
            </form>
          ) : null}

          {domain && !project.customDomainVerified ? (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-medium">DNS records</h3>
                <p className="text-sm text-muted-foreground">
                  Create these records at your DNS provider, wait for them to propagate, then click Verify.
                </p>
              </div>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-20">Type</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Value</TableHead>
                      <TableHead>Purpose</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="font-mono text-xs">TXT</TableCell>
                      <TableCell>
                        <DnsValue value={`_cloudmedia.${domain}`} />
                      </TableCell>
                      <TableCell>{project.customDomainToken ? <DnsValue value={project.customDomainToken} /> : '—'}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">Proves you own the domain</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-mono text-xs">CNAME</TableCell>
                      <TableCell>
                        <DnsValue value={domain} />
                      </TableCell>
                      <TableCell>
                        <DnsValue value={mediaHost} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">Routes requests to the media origin</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">
                The media origin must also hold a TLS certificate for {domain}; ask your platform administrator if HTTPS requests to the domain fail
                after verification.
              </p>
              {verifyError ? (
                <Alert variant="destructive">
                  <AlertTitle>Verification failed</AlertTitle>
                  <AlertDescription>{verifyError}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}

          {domain && project.customDomainVerified ? (
            <Alert variant="success">
              <BadgeCheck />
              <AlertTitle>Domain active</AlertTitle>
              <AlertDescription>
                Assets are delivered from <span className="font-mono">{project.deliveryBaseUrl}</span>.
              </AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Remove custom domain?"
        description={`Delivery URLs on ${domain ?? 'this domain'} stop working immediately. Media will be served from ${mediaHost}/${project.cloudName} again.`}
        confirmLabel="Remove domain"
        onConfirm={() => setDomain.mutateAsync(null)}
      />
    </div>
  );
}

function DnsValue({ value }: { value: string }) {
  return (
    <div className="flex items-center gap-1">
      <code className="break-all font-mono text-xs">{value}</code>
      <CopyButton value={value} variant="ghost" size="icon-xs" />
    </div>
  );
}
