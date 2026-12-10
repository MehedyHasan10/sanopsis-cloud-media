'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Waypoints } from 'lucide-react';
import type { Paginated } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { SimilarAsset } from '@/lib/api-contract-extensions';
import { qk } from '@/lib/query-keys';
import { formatPercent } from '@/lib/utils';
import { toPercent } from './ai-operations';

/** "Find similar" button that loads `GET /assets/:id/similar` (AI embeddings) on demand. */
export function SimilarAssets({ assetId, projectId, autoLoad = false }: { assetId: string; projectId: string; autoLoad?: boolean }) {
  const [requested, setRequested] = useState(autoLoad);
  const query = useQuery({
    queryKey: qk.assets.sub(assetId, 'similar'),
    queryFn: ({ signal }) => api.get<SimilarAsset[] | Paginated<SimilarAsset>>(`/assets/${assetId}/similar`, { projectId, signal }),
    select: (data) => (Array.isArray(data) ? data : data.items).filter((s) => s.asset.id !== assetId),
    enabled: requested,
    staleTime: 60_000,
  });

  if (!requested) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setRequested(true)}>
        <Waypoints /> Find similar images
      </Button>
    );
  }
  if (query.isPending) {
    return (
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-busy="true" aria-label="Loading similar images">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="aspect-square w-full rounded-md" />
        ))}
      </div>
    );
  }
  if (query.isError) return <ErrorState error={query.error} title="Similar images could not be loaded" onRetry={() => void query.refetch()} compact />;
  if (query.data.length === 0) {
    return <p className="text-sm text-muted-foreground">No similar images found. Index more images with “Similarity index” to improve results.</p>;
  }
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Similar images">
      {query.data.map(({ asset, score }) => (
        <li key={asset.id} className="min-w-0">
          <Link
            href={`/media/${asset.id}`}
            className="block rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            title={`${asset.filename} · ${formatPercent(toPercent(score), 0)} similar`}
          >
            <AssetThumb asset={asset} className="aspect-square w-full rounded-md border" />
            <p className="mt-1 truncate text-[11px] font-medium">{asset.filename}</p>
            <p className="text-[11px] text-muted-foreground tabular-nums">{formatPercent(toPercent(score), 0)} match</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
