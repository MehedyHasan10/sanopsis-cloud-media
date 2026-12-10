'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { RequireProject } from '@/components/common/require-project';
import { Button } from '@/components/ui/button';
import { AssetDetail } from './asset-detail';
import { isAssetTab, type AssetTab } from './asset-utils';

/** /media/[id]: full-page asset detail. The selected tab is mirrored into `?tab=`. */
export function AssetPageView({ assetId, initialTab }: { assetId: string; initialTab?: string }) {
  const onTabChange = useCallback((tab: AssetTab) => {
    const url = new URL(window.location.href);
    if (tab === 'preview') url.searchParams.delete('tab');
    else url.searchParams.set('tab', tab);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  return (
    <RequireProject>
      {() => (
        <div className="space-y-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link href="/media">
              <ArrowLeft /> Media library
            </Link>
          </Button>
          <AssetDetail assetId={assetId} variant="page" defaultTab={isAssetTab(initialTab) ? initialTab : undefined} onTabChange={onTabChange} />
        </div>
      )}
    </RequireProject>
  );
}
