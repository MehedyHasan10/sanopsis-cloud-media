'use client';

import { BookOpenCheck, FileJson, ExternalLink } from 'lucide-react';
import { MAX_PAGE_SIZE } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Code, CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, DocSection, DocSubsection, P, RefTable, UL } from '../doc-primitives';
import { ERROR_ENVELOPE, retrySnippets } from '../snippets/errors';

const STATUS_ROWS: Array<[number, string, string]> = [
  [400, 'Bad Request', 'Validation failed or a malformed transformation — message explains what to fix'],
  [401, 'Unauthorized', 'Missing or invalid credentials, expired upload token or signature'],
  [403, 'Forbidden', 'The key lacks a scope, the IP is not allowed, the project is suspended or strict transformations apply'],
  [404, 'Not Found', 'The resource does not exist or belongs to another project (ids are never leaked across projects)'],
  [409, 'Conflict', 'The public id already exists, or a duplicate upload was rejected by the project policy'],
  [413, 'Payload Too Large', 'The file exceeds the size limit or the storage quota (details carry the numbers)'],
  [415, 'Unsupported Media Type', 'The content is not an allowed format or does not match its extension'],
  [429, 'Too Many Requests', 'Rate limit reached — wait details.retryAfterSeconds'],
  [503, 'Service Unavailable', 'Maintenance mode or temporarily busy — retry later'],
  [507, 'Insufficient Storage', 'Platform disk space is critically low; uploads are paused'],
];

export function ErrorsSection() {
  const v = useDocs();
  return (
    <DocSection id="errors" title="Errors & rate limits" lead="Errors use standard HTTP status codes and one JSON envelope, so a single handler covers every endpoint.">
      <DocSubsection id="error-format" title="Error format">
        <Code lang="json" label="Error response" code={ERROR_ENVELOPE} />
        <UL>
          <li>
            <C>message</C> is human-readable and safe to show; <C>details</C> carries machine-readable extras (validation errors, limits,{' '}
            <C>retryAfterSeconds</C>, a <C>code</C> such as <C>EMAIL_NOT_VERIFIED</C>).
          </li>
          <li>
            <C>requestId</C> (also returned as the <C>X-Request-Id</C> header) identifies the request in server logs — include it when you report a
            problem.
          </li>
          <li>
            Dates are ISO-8601 in UTC, sizes are bytes. Lists take <C>page</C> (from 1) and <C>pageSize</C> (up to {MAX_PAGE_SIZE}).
          </li>
        </UL>
        <RefTable
          caption="HTTP status codes"
          head={['Status', 'Meaning', 'Typical cause']}
          rows={STATUS_ROWS.map(([code, name, cause]) => [
            <span key="c" className="font-mono font-semibold tabular-nums">
              {code}
            </span>,
            name,
            <span key="t" className="text-muted-foreground">
              {cause}
            </span>,
          ])}
        />
      </DocSubsection>

      <DocSubsection id="rate-limits" title="Rate limits & retries">
        <P>
          Requests are limited per API key (1,200 per minute by default; administrators can change the default and set a limit on each key) and per
          IP address on the authentication endpoints. Uncached transformations are also throttled per IP at the delivery origin. When you hit a limit the API answers <C>429</C> with{' '}
          <C>details.retryAfterSeconds</C>; temporarily busy services answer <C>503</C>. Back off for the indicated time and retry — retrying
          immediately only extends the wait.
        </P>
        <CodeTabs snippets={retrySnippets(v)} title="Retry with backoff" />
      </DocSubsection>

      <DocSubsection id="api-reference" title="API reference">
        <P>
          Every endpoint, parameter and schema is documented in the interactive OpenAPI reference served by the API. You can also import the OpenAPI
          document into Postman, Insomnia or a code generator.
        </P>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <a href={v.links.apiReference} target="_blank" rel="noreferrer">
              <BookOpenCheck aria-hidden />
              Interactive API reference
              <ExternalLink className="size-3.5 opacity-70" aria-hidden />
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={v.links.openApi} target="_blank" rel="noreferrer">
              <FileJson aria-hidden />
              OpenAPI JSON
              <ExternalLink className="size-3.5 opacity-70" aria-hidden />
            </a>
          </Button>
          <Button asChild variant="ghost">
            <a href={v.links.status}>System status</a>
          </Button>
        </div>
      </DocSubsection>
    </DocSection>
  );
}
