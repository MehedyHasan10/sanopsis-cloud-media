import type { Metadata } from 'next';
import { AssetPageView } from '@/components/assets/asset-page';

export const metadata: Metadata = { title: 'Asset' };

export default async function AssetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  return <AssetPageView assetId={id} initialTab={typeof tab === 'string' ? tab : undefined} />;
}
