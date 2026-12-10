'use client';

import { useCallback } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, ExternalLink, KeyRound, QrCode } from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import { CodeBlock } from '@/components/common/code-block';
import { CopyButton } from '@/components/common/copy-button';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { AssetEmbed } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { saveBlob } from '@/lib/utils';
import { SignedUrlPopover } from './asset-dialogs';
import { assetDeliveryUrl, isDeliverable, lastSegment } from './asset-utils';
import { ShareLinksCard } from './share-links';
import { useAssetProject } from './use-asset';

export function DeliveryTab({ asset }: { asset: AssetDto }) {
  const deliverable = isDeliverable(asset);
  return (
    <div className="space-y-6">
      {!deliverable ? (
        <Alert variant="warning">
          <KeyRound />
          <AlertDescription>
            {asset.deletedAt
              ? 'This asset is in the recycle bin, so it is not delivered. Restore it to use these URLs.'
              : `The asset is ${asset.status.toLowerCase()}, so delivery URLs, embeds and QR codes are not available yet.`}
          </AlertDescription>
        </Alert>
      ) : null}
      <DeliveryUrlsCard asset={asset} />
      {deliverable ? (
        <>
          <EmbedCard asset={asset} />
          <QrCodeCard asset={asset} />
        </>
      ) : null}
      <ShareLinksCard asset={asset} />
    </div>
  );
}

function UrlField({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-start gap-1.5">
        <code className="min-w-0 flex-1 rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs leading-5 break-all">{value}</code>
        <CopyButton value={value} size="icon-sm" />
        <Button asChild variant="outline" size="icon-sm">
          <a href={value} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label.toLowerCase()} in a new tab`}>
            <ExternalLink />
          </a>
        </Button>
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function DeliveryUrlsCard({ asset }: { asset: AssetDto }) {
  const { base, project } = useAssetProject(asset);
  const isPublic = asset.access === 'PUBLIC';
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Delivery URLs</CardTitle>
        <CardDescription>
          {isPublic
            ? 'Permanent URLs served by the media origin. Append transformations (e.g. w_800,f_auto) before the public ID.'
            : `This asset is ${asset.access.toLowerCase()}: these URLs only work with a valid signature.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {base ? (
          <>
            <UrlField label="Delivery URL" value={assetDeliveryUrl(asset, base)} />
            <UrlField
              label="Version-pinned URL"
              value={assetDeliveryUrl(asset, base, { version: asset.version })}
              hint={`Always serves version ${asset.version}, even after the file is replaced, and can be cached forever.`}
            />
            {asset.category === 'VIDEO' ? (
              <UrlField
                label="HLS master playlist"
                value={assetDeliveryUrl(asset, base, { extension: 'm3u8' })}
                hint="Adaptive streaming. The first request generates the HLS ladder if it does not exist yet."
              />
            ) : null}
            {project?.customDomain && !project.customDomainVerified ? (
              <p className="text-xs text-muted-foreground">The custom domain {project.customDomain} is not verified yet, so URLs use the default media origin.</p>
            ) : null}
          </>
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
        {!isPublic && isDeliverable(asset) ? (
          <SignedUrlPopover asset={asset} align="start">
            <Button variant="outline" size="sm">
              <KeyRound /> Generate signed URL
            </Button>
          </SignedUrlPopover>
        ) : null}
      </CardContent>
    </Card>
  );
}

function EmbedCard({ asset }: { asset: AssetDto }) {
  const embed = useQuery({
    queryKey: qk.assets.sub(asset.id, 'embed'),
    queryFn: ({ signal }) => api.get<AssetEmbed>(`/assets/${asset.id}/embed`, { signal }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Embed code</CardTitle>
        <CardDescription>
          {asset.access === 'PUBLIC'
            ? 'Snippets that point at the permanent public URL.'
            : 'The asset is not public, so these snippets use a signed URL that expires after 7 days.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {embed.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : embed.isError ? (
          <ErrorState compact error={embed.error} onRetry={() => void embed.refetch()} />
        ) : (
          <>
            <CodeBlock language="url" code={embed.data.url} />
            <CodeBlock language="html" code={embed.data.html} />
            <CodeBlock language="markdown" code={embed.data.markdown} />
            {embed.data.srcset ? <CodeBlock language="srcset" code={embed.data.srcset} /> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function BlobImage({ blob, alt, className }: { blob: Blob; alt: string; className?: string }) {
  // The object URL lives exactly as long as the <img> (React 19 ref cleanup revokes it).
  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const url = URL.createObjectURL(blob);
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob],
  );
  return <img ref={ref} alt={alt} className={className} />;
}

function QrCodeCard({ asset }: { asset: AssetDto }) {
  const qr = useQuery({
    queryKey: qk.assets.sub(asset.id, 'qr', { format: 'png', size: 512 }),
    queryFn: () => api.blob(`/assets/${asset.id}/qr`, { query: { format: 'png', size: 512 } }),
    staleTime: 5 * 60_000,
  });
  const download = useMutation({
    mutationFn: async (format: 'png' | 'svg') => {
      const { blob } = await api.blob(`/assets/${asset.id}/qr`, { query: { format, size: 1024 } });
      saveBlob(blob, `${lastSegment(asset.publicId)}-qr.${format}`);
      return format;
    },
    onSuccess: (format) => toast.success(`QR code saved as ${format.toUpperCase()}`),
    onError: (err) => toastError(err),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <QrCode className="size-4" aria-hidden /> QR code
        </CardTitle>
        <CardDescription>
          {asset.access === 'PUBLIC' ? 'Encodes the permanent public URL.' : 'Encodes a signed URL that expires after 7 days.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <div className="flex size-44 shrink-0 items-center justify-center rounded-lg border bg-white p-2">
          {qr.isPending ? (
            <Skeleton className="size-full" />
          ) : qr.isError ? (
            <p className="px-2 text-center text-xs text-destructive">Could not load the QR code</p>
          ) : (
            <BlobImage blob={qr.data.blob} alt={`QR code for ${asset.filename}`} className="size-full object-contain" />
          )}
        </div>
        <div className="space-y-2">
          {qr.isError ? <ErrorState compact error={qr.error} onRetry={() => void qr.refetch()} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" loading={download.isPending && download.variables === 'png'} disabled={download.isPending} onClick={() => download.mutate('png')}>
              <Download /> PNG
            </Button>
            <Button variant="outline" size="sm" loading={download.isPending && download.variables === 'svg'} disabled={download.isPending} onClick={() => download.mutate('svg')}>
              <Download /> SVG
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Downloads are 1024 px (PNG) or vector (SVG) for print.</p>
        </div>
      </CardContent>
    </Card>
  );
}
