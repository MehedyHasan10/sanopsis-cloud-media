'use client';

import { CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, EndpointTable, P, RefTable, UL } from '../doc-primitives';
import { browserTokenUploadSnippets, bulkUploadSnippets, presignSnippets, resumableSnippets, singleUploadSnippets } from '../snippets/upload';

const UPLOAD_FIELDS: Array<[string, string]> = [
  ['file', 'The file (required). Its real type is detected from the content, not the extension.'],
  ['folder', 'Folder path, e.g. marketing/2026 (created when missing). Becomes the public id prefix.'],
  ['publicId', 'Explicit public id. Without it the slugified file name plus a short random suffix is used.'],
  ['access', 'PUBLIC, SIGNED or PRIVATE (defaults to the project setting).'],
  ['tags', 'Comma-separated tags.'],
  ['title, description, altText', 'Descriptive metadata.'],
  ['uploadPreset', 'Name of an upload preset whose settings apply to this upload.'],
  ['overwrite', 'true replaces an existing asset with the same public id (as a new version).'],
  ['useFilename / uniqueFilename', 'Control how the public id is derived from the file name (both default to true).'],
  ['eager', 'Transformations to pre-render, separated by ";" (e.g. w_400,c_fill;w_1200,f_webp).'],
  ['wait', 'false returns immediately with 202 instead of waiting for the malware scan (default true).'],
  ['projectId', 'Only with dashboard sessions; API keys imply their project.'],
];

export function UploadingSection() {
  const v = useDocs();
  return (
    <DocSection
      id="uploading"
      title="Uploading"
      lead="Every upload is streamed, type-checked, quota-checked and malware-scanned before it can be delivered. Choose the flavour that fits the file size and where the upload starts."
    >
      <EndpointTable
        rows={[
          { method: 'POST', path: '/upload', description: 'One file (multipart/form-data)' },
          { method: 'POST', path: '/upload/bulk', description: 'Up to 50 files in one request' },
          { method: 'POST', path: '/upload/presigned', description: 'Short-lived token for browser uploads' },
          { method: 'POST', path: '/upload/sessions', description: 'Start a resumable multipart upload' },
          { method: 'GET', path: '/upload/sessions/:id', description: 'Session state and parts received (resume point)' },
          { method: 'PUT', path: '/upload/sessions/:id/parts/:n', description: 'Upload one part (raw bytes)' },
          { method: 'POST', path: '/upload/sessions/:id/complete', description: 'Assemble the parts and create the asset' },
          { method: 'DELETE', path: '/upload/sessions/:id', description: 'Abort and release the reserved quota' },
        ]}
      />

      <DocSubsection id="upload-single" title="Single upload">
        <P>
          Send <C>multipart/form-data</C> to <C>POST /upload</C>. Text fields should come before the file part. The response is the asset:
        </P>
        <UL>
          <li>
            <C>201</C> — stored, scanned and <C>READY</C>; <C>url</C> holds the permanent URL for public assets.
          </li>
          <li>
            <C>202</C> — stored, malware scan still running (<C>status: SCANNING</C>). Poll <C>GET /assets/:id</C> or listen for the{' '}
            <C>asset.uploaded</C> webhook.
          </li>
          <li>
            <C>200</C> — an identical file already exists and the project&apos;s duplicate policy returns it (<C>outcome: duplicate</C>).
          </li>
        </UL>
        <CodeTabs snippets={singleUploadSnippets(v)} title="POST /upload" />
        <RefTable caption="Upload fields" head={['Field', 'Description']} rows={UPLOAD_FIELDS.map(([field, description]) => [<C key="f">{field}</C>, description])} />
        <Callout tone="info">
          <p>
            Uploads are rejected with <C>413</C> when the file exceeds the size limit or the project quota, and with <C>415</C> when the content is not
            an allowed format or does not match its extension. A public id that already exists returns <C>409</C> unless you pass{' '}
            <C>overwrite=true</C>.
          </p>
        </Callout>
      </DocSubsection>

      <DocSubsection id="upload-bulk" title="Bulk upload">
        <P>
          Repeat the <C>files</C> part (up to 50 files). Shared fields such as <C>folder</C> and <C>tags</C> apply to every file, and each file succeeds or
          fails on its own: <C>results</C> holds one entry per file with either <C>asset</C> or <C>error</C>.
        </P>
        <CodeTabs snippets={bulkUploadSnippets(v)} title="POST /upload/bulk" />
      </DocSubsection>

      <DocSubsection id="upload-browser" title="Browser uploads with upload tokens">
        <P>
          Your backend authenticates its own user, then asks for a token constrained to a folder, size and formats. The browser uploads directly to the
          API with the token in the <C>X-Upload-Token</C> header — the API secret never leaves your server, and the browser cannot change the
          constraints. Tokens live 30 – 3600 seconds (600 by default).
        </P>
        <CodeTabs snippets={presignSnippets(v)} title="1 · Your server: POST /upload/presigned" />
        <CodeTabs snippets={browserTokenUploadSnippets()} title="2 · The browser: POST /upload" />
      </DocSubsection>

      <DocSubsection id="upload-resumable" title="Resumable multipart uploads">
        <P>
          For large files (the SDK switches automatically above 32 MiB) create a session, upload parts in any order and in parallel, then complete it.
          Quota is reserved when the session starts. If the connection drops, <C>GET /upload/sessions/:id</C> returns <C>uploadedParts</C> so you only
          send what is missing. Parts may carry an <C>X-Part-Sha256</C> header that the server verifies.
        </P>
        <CodeTabs snippets={resumableSnippets(v)} title="Upload sessions" />
      </DocSubsection>
    </DocSection>
  );
}
