'use client';

import { CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { C, Callout, DocSection, DocSubsection, EndpointTable, P, RefTable } from '../doc-primitives';
import { listAssetsSnippets, shareSnippets, updateAssetSnippets, versionSnippets } from '../snippets/assets';

const FILTERS: Array<[string, string]> = [
  ['q', 'Free text: file name, public id, title, alt text and tags'],
  ['category', 'IMAGE, VIDEO, AUDIO, DOCUMENT or ARCHIVE'],
  ['folder / folderId', 'Folder path (empty = root) or folder id; add recursive=true for sub-folders'],
  ['tags', 'Comma-separated; every tag must match'],
  ['access, status, format', 'PUBLIC/SIGNED/PRIVATE · UPLOADING/SCANNING/READY/QUARANTINED/FAILED · e.g. jpg'],
  ['favorite, trash', 'true lists favorites / the recycle bin'],
  ['from, to', 'ISO-8601 creation date range'],
  ['sort, order', 'createdAt, updatedAt, filename or size · asc or desc'],
  ['page, pageSize', '1-based page; pageSize up to 200'],
];

export function AssetsSection() {
  const v = useDocs();
  return (
    <DocSection
      id="assets"
      title="Managing assets"
      lead="Assets are identified by an id (UUID) in the API and by their public id in delivery URLs. Deleted assets go to a recycle bin first and can be restored until they are purged."
    >
      <EndpointTable
        rows={[
          { method: 'GET', path: '/assets', description: 'Search and list (paginated)' },
          { method: 'GET', path: '/assets/:id', description: 'One asset' },
          { method: 'PATCH', path: '/assets/:id', description: 'Rename, re-id, move, tag, describe, change access' },
          { method: 'DELETE', path: '/assets/:id', description: 'Recycle bin (?permanent=true purges)' },
          { method: 'POST', path: '/assets/:id/restore', description: 'Restore from the recycle bin' },
          { method: 'POST', path: '/assets/:id/publish', description: 'Make public (unpublish revokes and purges caches)' },
          { method: 'PUT', path: '/assets/:id/file', description: 'Replace the content, keep the URL' },
          { method: 'GET', path: '/assets/:id/versions', description: 'Version history' },
          { method: 'POST', path: '/assets/:id/versions/:v/restore', description: 'Roll back to a version' },
          { method: 'POST', path: '/assets/:id/share', description: 'Revocable share link' },
          { method: 'POST', path: '/assets/:id/signed-url', description: 'Expiring signed delivery URL' },
          { method: 'POST', path: '/assets/bulk', description: 'Bulk delete, restore, move, tag, publish…' },
        ]}
      />

      <DocSubsection id="assets-list" title="List & search">
        <P>
          Lists are paginated as <C>{'{ items, total, page, pageSize, totalPages }'}</C>. Combine any of these filters:
        </P>
        <RefTable caption="Asset filters" head={['Parameter', 'Meaning']} rows={FILTERS.map(([name, meaning]) => [<C key="n">{name}</C>, meaning])} />
        <CodeTabs snippets={listAssetsSnippets(v)} title="GET /assets" />
      </DocSubsection>

      <DocSubsection id="assets-update" title="Update, delete & restore">
        <P>
          <C>PATCH</C> changes only the fields you send. Changing <C>publicId</C> changes the delivery URL; changing <C>access</C> to <C>PRIVATE</C>{' '}
          (or calling <C>unpublish</C>) purges cached derivatives so the old URL stops working.
        </P>
        <CodeTabs snippets={updateAssetSnippets(v)} title="Update and delete" />
        <Callout tone="info">
          <p>
            Trashed assets are purged automatically after the project&apos;s retention period. Use <C>POST /assets/bulk</C> with an <C>action</C> and
            up to 500 <C>ids</C> for batch operations; it reports <C>succeeded</C> and <C>failed</C> ids.
          </p>
        </Callout>
      </DocSubsection>

      <DocSubsection id="assets-versions" title="Versions">
        <P>
          Replacing a file keeps the asset id, public id and URL and records a new version. Add <C>{'v<version>'}</C> to delivery URLs to bust caches
          after a replacement. Restoring an old version copies it into a new current version, so history is never lost.
        </P>
        <CodeTabs snippets={versionSnippets(v)} title="Versions" />
      </DocSubsection>

      <DocSubsection id="assets-sharing" title="Share links & signed URLs">
        <P>
          Share links (<C>{`${v.mediaUrl}/s/<token>`}</C>) can expire, limit downloads, require a password and be revoked at any time. Signed URLs
          are expiring delivery URLs — the way to serve <C>SIGNED</C> and <C>PRIVATE</C> assets.
        </P>
        <CodeTabs snippets={shareSnippets(v)} title="Sharing" />
      </DocSubsection>
    </DocSection>
  );
}
