'use client';

import { buildDeliveryUrl, CATEGORY_LABELS, CATEGORY_URL_SEGMENT, FORMATS, type AssetCategory } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { Code, CodeTabs } from '../code-tabs';
import { useDocs } from '../docs-context';
import { PLACEHOLDERS } from '../docs-values';
import { C, Callout, DocSection, DocSubsection, P, RefTable, UL } from '../doc-primitives';
import { hlsSnippet, responsiveImageSnippet, signedDeliverySnippets } from '../snippets/delivery';

function UrlList({ rows }: { rows: Array<{ label: string; url: string }> }) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {rows.map((row) => (
        <li key={row.label} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4">
          <span className="w-48 shrink-0 text-sm text-muted-foreground">{row.label}</span>
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <code className="min-w-0 flex-1 font-mono text-[13px] break-all">{row.url}</code>
            <CopyButton value={row.url} variant="ghost" size="icon-xs" className="shrink-0" />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DeliverySection() {
  const v = useDocs();
  const url = (category: AssetCategory, publicId: string, extension: string, extra: { transformation?: string; version?: number; query?: Record<string, string> } = {}) =>
    buildDeliveryUrl({ ...v.delivery, category, publicId, extension, ...extra });
  const categories = Object.keys(CATEGORY_URL_SEGMENT) as AssetCategory[];
  const customBase = `https://${v.customDomain ?? PLACEHOLDERS.customDomain}`;
  const grammarBase = v.live ? v.deliveryBase : `${v.mediaUrl}/{cloudName}`;
  // Path part of a delivery URL (what the signature covers), without scheme and host.
  const signedPathExample = url('IMAGE', 'products/red-sneaker', 'jpg', { transformation: 'w_800' }).replace(/^[a-z]+:\/\/[^/]+/i, '');

  return (
    <DocSection
      id="delivery"
      title="Delivery URLs"
      lead="Media is served from the delivery origin with HTTP caching, range requests and access checks. URLs are predictable: build them yourself, no API call needed."
    >
      <DocSubsection id="delivery-grammar" title="URL structure">
        <Code
          lang="text"
          label="Grammar"
          code={`${grammarBase}/{type?}/{transformations?}/{v<version>?}/{publicId}.{ext}[?dl=1]\n\ntype             images | videos | audio | documents | files   (optional, validated when present)\ntransformations  comma-separated params, steps chained with "/" (see Transformations)\nv<version>       pins a version; versioned URLs are cached as immutable\npublicId         may contain "/" (folders); the extension selects the output format\n?dl=1            download as an attachment`}
        />
        <RefTable
          caption="Type segments"
          head={['Segment', 'Category', 'Formats']}
          rows={categories.map((category) => [
            <C key="s">{CATEGORY_URL_SEGMENT[category]}</C>,
            CATEGORY_LABELS[category],
            <span key="f" className="text-muted-foreground">
              {FORMATS.filter((f) => f.category === category)
                .map((f) => f.format)
                .join(', ')}
            </span>,
          ])}
        />
        <UrlList
          rows={[
            { label: 'Original image', url: url('IMAGE', 'products/red-sneaker', 'jpg') },
            { label: 'Converted to WebP', url: url('IMAGE', 'products/red-sneaker', 'webp') },
            { label: 'Resized + cropped', url: url('IMAGE', 'products/red-sneaker', 'jpg', { transformation: 'w_500,h_700,c_fill,q_80' }) },
            { label: 'Pinned to version 3', url: url('IMAGE', 'products/red-sneaker', 'jpg', { version: 3 }) },
            { label: 'Document', url: url('DOCUMENT', 'catalogs/spring', 'pdf') },
            { label: 'Audio', url: url('AUDIO', 'podcasts/episode-12', 'mp3') },
            { label: 'Archive download', url: url('ARCHIVE', 'press/media-kit', 'zip', { query: { dl: '1' } }) },
          ]}
        />
        <UL>
          <li>
            <C>PUBLIC</C> assets are served to anyone. <C>SIGNED</C> and <C>PRIVATE</C> assets require a valid signature; missing, private and revoked
            assets all answer <C>404</C>.
          </li>
          <li>
            Responses carry <C>ETag</C> and <C>Last-Modified</C>, support <C>Range</C> requests, and are cached according to the project&apos;s cache
            settings.
          </li>
          <li>
            Share links live under <C>{`${v.mediaUrl}/s/<token>`}</C> (add <C>/download</C> to force a download).
          </li>
        </UL>
        <Code lang="html" label="Responsive image" code={responsiveImageSnippet(v)} />
      </DocSubsection>

      <DocSubsection id="delivery-video" title="Video & streaming">
        <P>
          Request the <C>.m3u8</C> extension of a video for an adaptive HLS master playlist; segments are served from the same origin. An image
          extension returns a still frame (pick the time with <C>so_</C>), and video/audio transformations produce transcoded renditions.
        </P>
        <UrlList
          rows={[
            { label: 'Original video', url: url('VIDEO', 'promo/launch', 'mp4') },
            { label: 'HLS master playlist', url: url('VIDEO', 'promo/launch', 'm3u8') },
            { label: 'Poster frame at 2 s', url: url('VIDEO', 'promo/launch', 'jpg', { transformation: 'w_1280,so_2' }) },
            { label: '720p WebM rendition', url: url('VIDEO', 'promo/launch', 'webm', { transformation: 'h_720,vc_vp9' }) },
          ]}
        />
        <Callout tone="info" title="Renditions are generated in the background">
          <p>
            The first request for a new video/audio rendition or HLS stream answers <C>202</C> with{' '}
            <C>{'{ "status": "processing", "jobId": "…" }'}</C> and a <C>Retry-After</C> header. Retry after the indicated delay, pre-generate with{' '}
            <C>eager</C> transformations at upload time, or wait for the <C>job.completed</C> webhook.
          </p>
        </Callout>
        <Code lang="javascript" label="HLS playback (hls.js)" code={hlsSnippet(v)} />
      </DocSubsection>

      <DocSubsection id="delivery-signed" title="Signed delivery">
        <P>
          Append <C>?exp=&lt;unix&gt;&amp;sig=&lt;signature&gt;&amp;key=&lt;api_key&gt;</C> to a delivery URL to grant time-limited access. The signature
          binds the exact path — including the transformation — and the expiry, so it cannot be reused for another variant:
        </P>
        <Code
          lang="text"
          label="Signature"
          code={`sig = base64url( HMAC_SHA256( api_secret, "<api_key>\\n<path>\\n<exp>" ) )\n\n<path>  the URL path exactly as requested, e.g. ${signedPathExample}\n<exp>   expiry as unix seconds\nbase64url without "=" padding`}
        />
        <CodeTabs snippets={signedDeliverySnippets(v)} title="Sign a delivery URL on your server" />
        <P className="text-muted-foreground">
          Prefer not to handle secrets? <C>POST /assets/:id/signed-url</C> returns a ready-made signed URL (see{' '}
          <a href="#assets-sharing" className="font-medium text-primary underline-offset-4 hover:underline">
            Share links & signed URLs
          </a>
          ).
        </P>
      </DocSubsection>

      <DocSubsection id="delivery-domains" title="Custom domains">
        <P>
          After a project&apos;s custom domain is verified (DNS TXT record, configured in project settings), the domain maps to the project and the cloud
          name segment is dropped:
        </P>
        <UrlList
          rows={[
            { label: 'Default host', url: buildDeliveryUrl({ baseUrl: v.mediaUrl, cloudName: v.cloudName, publicId: 'products/red-sneaker', extension: 'jpg', transformation: 'w_300' }) },
            { label: v.customDomain ? 'Your custom domain' : 'Custom domain', url: buildDeliveryUrl({ baseUrl: customBase, publicId: 'products/red-sneaker', extension: 'jpg', transformation: 'w_300' }) },
          ]}
        />
        <P className="text-muted-foreground">
          When signing URLs on a custom domain, sign the path exactly as requested on that host (without the cloud name).
        </P>
      </DocSubsection>
    </DocSection>
  );
}
