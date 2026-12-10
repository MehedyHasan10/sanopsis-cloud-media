'use client';

import { ExternalLink } from 'lucide-react';
import { CopyButton } from '@/components/common/copy-button';
import { Code, CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, P, Step } from '../doc-primitives';
import { envSnippet, firstUploadSnippets, quickStartUrls, sampleAssetJson } from '../snippets/quick-start';

function UrlRow({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="w-40 shrink-0 text-sm font-medium">{label}</div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-[13px]" title={value}>
          {value}
        </code>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={`Open ${label}`}
          >
            <ExternalLink className="size-4" aria-hidden />
          </a>
        ) : null}
        <CopyButton value={value} variant="ghost" size="icon-sm" />
      </div>
    </div>
  );
}

export function QuickStartSection() {
  const v = useDocs();
  const urls = quickStartUrls(v);
  return (
    <DocSection
      id="quick-start"
      title="Quick start"
      lead={
        <>
          {v.appName} stores, transforms and delivers images, videos, audio and documents. You manage media through a JSON REST API and serve it from a
          fast delivery origin with on-the-fly transformations in the URL.
        </>
      }
    >
      <DocSubsection id="base-urls" title="Base URLs">
        <div className="divide-y rounded-lg border bg-card">
          <UrlRow label="REST API" value={v.apiBase} />
          <UrlRow label="Media delivery" value={v.mediaUrl} />
          <UrlRow label={v.live ? 'Project delivery base' : 'Delivery base'} value={v.deliveryBase} />
          <UrlRow label="API reference" value={v.links.apiReference} href={v.links.apiReference} />
          <UrlRow label="OpenAPI JSON" value={v.links.openApi} href={v.links.openApi} />
        </div>
        {v.live ? (
          <P>
            Project ID <C>{v.projectId}</C> · cloud name <C>{v.cloudName}</C>. API keys are bound to a project, so requests made with a key never need the
            project ID.
          </P>
        ) : (
          <P>
            Replace <C>{'<cloud_name>'}</C> with your project&apos;s cloud name and <C>{'<api_key>'}</C> / <C>{'<api_secret>'}</C> with credentials from
            the <a href={v.links.apiKeys} className="font-medium text-primary underline-offset-4 hover:underline">API Keys</a> page of the dashboard.
          </P>
        )}
      </DocSubsection>

      <DocSubsection id="first-upload" title="Your first upload">
        <ol className="space-y-8">
          <Step n={1} title="Create an API key">
            <P>
              Open <a href={v.links.apiKeys} className="font-medium text-primary underline-offset-4 hover:underline">API Keys</a>, create a key with the{' '}
              <C>upload</C> and <C>assets:read</C> scopes and copy the secret — it is shown only once. Keep the secret on your servers; browsers upload with{' '}
              <a href="#signed-uploads" className="font-medium text-primary underline-offset-4 hover:underline">signed uploads</a> instead.
            </P>
          </Step>
          <Step n={2} title="Configure your environment">
            <Code lang="bash" code={envSnippet(v)} />
            <P className="text-muted-foreground">
              The JavaScript SDK (<C>npm install @cloudmedia/sdk</C>) reads these variables with <C>CloudMedia.fromEnv()</C>.
            </P>
          </Step>
          <Step n={3} title="Upload a file">
            <CodeTabs snippets={firstUploadSnippets(v)} title="POST /upload" />
          </Step>
          <Step n={4} title="Read the response">
            <P>
              The API answers <C>201 Created</C> with the asset once the malware scan passed (<C>202 Accepted</C> while it is still scanning — poll{' '}
              <C>GET /assets/:id</C> until <C>status</C> is <C>READY</C>). Public assets carry their permanent URL in <C>url</C>.
            </P>
            <Code lang="json" label="Response (abridged)" code={sampleAssetJson(v)} />
          </Step>
          <Step n={5} title="Deliver and transform">
            <P>Use the URL as is, or add transformation parameters in front of the public id — derivatives are generated on first request and cached.</P>
            <Code lang="text" label="Original" code={urls.original} />
            <Code lang="text" label="600 px wide, cropped to fill, as WebP" code={urls.transformed} />
          </Step>
        </ol>
        <Callout tone="tip" title="Next steps">
          <p>
            Explore every parameter in <a href="#transformations" className="font-medium underline underline-offset-4">Transformations</a>, subscribe to
            events with <a href="#webhooks" className="font-medium underline underline-offset-4">Webhooks</a>, or try requests interactively in the{' '}
            <a href={v.links.apiReference} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
              API reference
            </a>
            .
          </p>
        </Callout>
      </DocSubsection>
    </DocSection>
  );
}
