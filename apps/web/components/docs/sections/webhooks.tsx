'use client';

import { WEBHOOK_EVENTS } from '@cloudmedia/shared';
import { Code, CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, P, RefTable, Step } from '../doc-primitives';
import { createWebhookSnippet, verifyWebhookSnippets, webhookHeadersText, webhookPayloadJson } from '../snippets/webhooks';

const EVENT_DESCRIPTIONS: Record<string, { when: string; data: string }> = {
  'asset.uploaded': { when: 'A new asset passed the malware scan (also copies and AI-derived assets)', data: 'assetId, publicId, format, size, access' },
  'asset.processed': { when: 'Post-upload processing finished (metadata, thumbnails, eager transformations…)', data: 'assetId, publicId + processing results' },
  'asset.updated': { when: 'Metadata, public id, folder or access changed', data: 'assetId, fields' },
  'asset.deleted': { when: 'Moved to the recycle bin', data: 'assetId, publicId' },
  'asset.restored': { when: 'Restored from the recycle bin', data: 'assetId, publicId' },
  'asset.purged': { when: 'Deleted permanently', data: 'assetId, publicId' },
  'asset.published': { when: 'Made public', data: 'assetId, publicId' },
  'asset.unpublished': { when: 'Public access revoked', data: 'assetId, publicId' },
  'asset.quarantined': { when: 'Malware detected — the file was removed', data: 'assetId, publicId, signature' },
  'job.completed': { when: 'A processing job finished (transcode, HLS, AI, document…)', data: 'jobId, type, assetId, result' },
  'job.failed': { when: 'A processing job failed after its retries', data: 'jobId, type, assetId, error' },
  'quota.warning': { when: 'Storage usage crossed the warning threshold', data: 'usedBytes, quotaBytes, percent' },
};

export function WebhooksSection() {
  const v = useDocs();
  return (
    <DocSection
      id="webhooks"
      title="Webhooks"
      lead={
        <>
          Get an HTTPS <C>POST</C> when something happens in a project instead of polling. Manage endpoints on the{' '}
          <a href={v.links.webhooks} className="font-medium text-primary underline-offset-4 hover:underline">
            Webhooks
          </a>{' '}
          page or through <C>/webhooks</C>.
        </>
      }
    >
      <Code lang="bash" label="Create a webhook" code={createWebhookSnippet(v)} />

      <DocSubsection id="webhook-events" title="Events">
        <RefTable
          caption="Webhook events"
          head={['Event', 'Sent when', 'data fields']}
          rows={WEBHOOK_EVENTS.map((event) => {
            const doc = EVENT_DESCRIPTIONS[event];
            return [
              <C key="e">{event}</C>,
              doc?.when ?? '—',
              <span key="d" className="font-mono text-xs text-muted-foreground">
                {doc?.data ?? '—'}
              </span>,
            ];
          })}
        />
      </DocSubsection>

      <DocSubsection id="webhook-payload" title="Payload">
        <P>
          Every delivery is a JSON body <C>{'{ id, event, createdAt, projectId, data }'}</C>. <C>id</C> is unique per event and repeated on retries —
          use it to ignore duplicates.
        </P>
        <div className="grid gap-4 lg:grid-cols-2">
          <Code lang="text" label="Request headers" code={webhookHeadersText(v)} />
          <Code lang="json" label="Body" code={webhookPayloadJson(v)} />
        </div>
        <Callout tone="info" title="Delivery and retries">
          <p>
            Answer with any <C>2xx</C> status within 10 seconds. Other responses and timeouts are retried with exponential backoff (up to 8 attempts); an
            endpoint that keeps failing is disabled automatically. Every attempt is listed in <C>GET /webhooks/:id/deliveries</C>, and{' '}
            <C>POST /webhooks/:id/test</C> sends a test event.
          </p>
        </Callout>
      </DocSubsection>

      <DocSubsection id="webhook-verify" title="Verifying signatures">
        <ol className="space-y-6">
          <Step n={1} title="Read the raw body and the signature header">
            <P>
              <C>X-CloudMedia-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</C>. Verify the bytes exactly as received — parsing and re-serialising the JSON
              changes them. Parse every <C>v1</C> value; the request is authentic when one of them matches.
            </P>
          </Step>
          <Step n={2} title="Recompute the HMAC">
            <Code lang="text" label="Signature" code={'v1 = hex( HMAC_SHA256( webhook_secret, "<t>.<raw request body>" ) )'} />
          </Step>
          <Step n={3} title="Compare safely and check the timestamp">
            <P>
              Use a constant-time comparison and reject timestamps more than a few minutes away from your clock (300 seconds below) to block replayed
              requests.
            </P>
          </Step>
        </ol>
        <CodeTabs snippets={verifyWebhookSnippets()} title="Verify a delivery" />
      </DocSubsection>
    </DocSection>
  );
}
