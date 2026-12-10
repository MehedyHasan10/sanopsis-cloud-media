'use client';

import { useState } from 'react';
import { Archive, FileText, Film, Image as ImageIcon, Music } from 'lucide-react';
import type { AssetCategory } from '@cloudmedia/shared';
import { cn } from '@/lib/utils';

export const CATEGORY_ICONS: Record<AssetCategory, typeof ImageIcon> = {
  IMAGE: ImageIcon,
  VIDEO: Film,
  AUDIO: Music,
  DOCUMENT: FileText,
  ARCHIVE: Archive,
};

export interface ThumbAsset {
  thumbnailUrl: string | null;
  category: AssetCategory;
  filename: string;
  altText?: string | null;
  dominantColor?: string | null;
  format?: string;
}

/** Thumbnail with a category-icon fallback (no thumbnail yet, still processing, or load error). */
export function AssetThumb({ asset, className, fit = 'cover' }: { asset: ThumbAsset; className?: string; fit?: 'cover' | 'contain' }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const Icon = CATEGORY_ICONS[asset.category] ?? FileText;
  if (asset.thumbnailUrl && failedUrl !== asset.thumbnailUrl) {
    return (
      <div
        className={cn('relative overflow-hidden bg-muted', fit === 'contain' && 'bg-checkerboard', className)}
        style={asset.dominantColor && fit === 'cover' ? { backgroundColor: asset.dominantColor } : undefined}
      >
        <img
          src={asset.thumbnailUrl}
          alt={asset.altText ?? asset.filename}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailedUrl(asset.thumbnailUrl)}
          className={cn('size-full', fit === 'cover' ? 'object-cover' : 'object-contain')}
        />
      </div>
    );
  }
  return (
    <div className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)} role="img" aria-label={asset.filename}>
      <div className="flex flex-col items-center gap-1">
        <Icon className="size-6" aria-hidden />
        {asset.format ? <span className="font-mono text-[10px] uppercase">{asset.format}</span> : null}
      </div>
    </div>
  );
}
