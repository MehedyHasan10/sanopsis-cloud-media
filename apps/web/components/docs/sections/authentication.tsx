'use client';

import type { ReactNode } from 'react';
import { KeyRound, MonitorSmartphone, Upload, type LucideIcon } from 'lucide-react';
import { API_KEY_SCOPES, DEFAULT_API_KEY_SCOPES } from '@cloudmedia/shared';
import { Badge } from '@/components/ui/badge';
import { Code, CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, P, RefTable, UL } from '../doc-primitives';
import { apiKeySnippets, sessionSnippet, signedFormSnippet, signUploadSnippets } from '../snippets/auth';

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  'assets:read': 'List, search and read assets, folders, tags and versions; create signed URLs',
  'assets:write': 'Update metadata, move, rename, replace files, manage folders',
  'assets:delete': 'Move assets to the recycle bin and purge them',
  'assets:publish': 'Publish / unpublish assets and create share links',
  upload: 'Upload files and create upload tokens and sessions',
  transform: 'Render transformations through the API',
  'analytics:read': 'Usage and analytics',
  'jobs:read': 'Read processing jobs',
  'ai:use': 'Run AI analysis on assets',
  'presets:manage': 'Manage upload presets and named transformations',
  'webhooks:manage': 'Create and manage webhooks',
};

function MethodCard({ icon: Icon, title, use, children }: { icon: LucideIcon; title: string; use: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">{use}</p>
        </div>
      </div>
      <div className="mt-3 text-sm leading-6 text-foreground/90">{children}</div>
    </div>
  );
}

export function AuthenticationSection() {
  const v = useDocs();
  const defaults = new Set<string>(DEFAULT_API_KEY_SCOPES);
  return (
    <DocSection id="authentication" title="Authentication" lead="Every request is authenticated. Pick the mechanism that matches where your code runs.">
      <div className="grid gap-3 md:grid-cols-3">
        <MethodCard icon={KeyRound} title="API keys" use="Servers, scripts, CI">
          <C>api_key:api_secret</C> as HTTP Basic or Bearer credentials. Bound to one project, with scopes.
        </MethodCard>
        <MethodCard icon={Upload} title="Signed uploads" use="Browsers & mobile apps">
          Short-lived upload tokens or HMAC-signed form fields created by your server. The secret never leaves it.
        </MethodCard>
        <MethodCard icon={MonitorSmartphone} title="Dashboard sessions" use="The web dashboard">
          15-minute access tokens plus a rotating HttpOnly refresh cookie. Not meant for integrations.
        </MethodCard>
      </div>

      <DocSubsection id="api-keys" title="API keys">
        <P>
          Send the key and secret with every request, either as <C>Authorization: Basic base64(api_key:api_secret)</C> or as{' '}
          <C>Authorization: Bearer api_key:api_secret</C>. The project is implied by the key. Keys can be limited to IP ranges, given an expiry and a
          per-key rate limit, and rotated with a grace period during which the previous secret still works.
        </P>
        <CodeTabs snippets={apiKeySnippets(v)} title="Authenticated request" />
        <RefTable
          caption="API key scopes"
          head={['Scope', 'Grants', '']}
          rows={API_KEY_SCOPES.map((scope) => [
            <C key="s">{scope}</C>,
            <span key="d" className="text-muted-foreground">
              {SCOPE_DESCRIPTIONS[scope] ?? '—'}
            </span>,
            defaults.has(scope) ? (
              <Badge key="b" variant="secondary" className="font-normal">
                default
              </Badge>
            ) : null,
          ])}
        />
        <Callout tone="warning" title="Keep secrets on the server">
          <p>
            Never ship an API secret in a browser bundle or mobile app. Create keys with the smallest set of scopes you need and rotate them from the{' '}
            <a href={v.links.apiKeys} className="font-medium underline underline-offset-4">
              API Keys
            </a>{' '}
            page.
          </p>
        </Callout>
      </DocSubsection>

      <DocSubsection id="dashboard-sessions" title="Dashboard sessions">
        <P>
          The dashboard signs in with <C>POST /auth/login</C> and receives a short-lived bearer token. Because sessions belong to a person rather than a
          project, project-scoped calls pass <C>projectId</C> (query or body) or an <C>X-Project-Id</C> header.
        </P>
        <Code lang="bash" code={sessionSnippet(v)} />
      </DocSubsection>

      <DocSubsection id="signed-uploads" title="Signed uploads">
        <P>Browsers can upload directly to the API without your API secret in two ways:</P>
        <UL>
          <li>
            <strong>Upload tokens</strong> — your server calls <C>POST /upload/presigned</C> and hands the token to the browser, which sends it as{' '}
            <C>X-Upload-Token</C>. Folder, public id, size and formats are locked into the token. See{' '}
            <a href="#upload-browser" className="font-medium text-primary underline-offset-4 hover:underline">
              Browser uploads
            </a>
            .
          </li>
          <li>
            <strong>Signed form fields</strong> (Cloudinary-style) — your server signs the upload parameters; the browser posts them with the file and
            no <C>Authorization</C> header.
          </li>
        </UL>
        <P>The signature covers every form field except <C>file</C>, <C>api_key</C> and <C>signature</C>, sorted by name:</P>
        <Code
          lang="text"
          label="Signature"
          code={'signature = hex( HMAC_SHA256( api_secret, "k1=v1&k2=v2&…&timestamp=<unix seconds>" ) )\n\n# fields sent: the signed fields + timestamp + api_key + signature + file'}
        />
        <UL>
          <li>
            <C>timestamp</C> (unix seconds) is required and must be within 10 minutes of the server clock.
          </li>
          <li>
            The key needs the <C>upload</C> scope. Signed values such as <C>folder</C>, <C>public_id</C>, <C>tags</C>, <C>access</C> and{' '}
            <C>upload_preset</C> are enforced — changing them invalidates the signature.
          </li>
          <li>Values are signed exactly as sent: lists as comma-separated text, booleans as <C>true</C>/<C>false</C>, empty values skipped.</li>
        </UL>
        <CodeTabs snippets={signUploadSnippets()} title="Sign on your server" />
        <Code lang="javascript" label="Browser" code={signedFormSnippet(v)} />
        <Callout title="Unsigned uploads">
          <p>
            An <a href={v.links.presets} className="font-medium underline underline-offset-4">upload preset</a> marked as unsigned accepts uploads with just{' '}
            <C>upload_preset</C> and <C>cloud_name</C> form fields. They are rate-limited per IP address and the preset decides folder, access and
            allowed formats — use them only for low-risk public uploads.
          </p>
        </Callout>
      </DocSubsection>
    </DocSection>
  );
}
