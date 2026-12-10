'use client';

import { Globe, KeyRound, Lock, Star } from 'lucide-react';
import type { AssetAccess, AssetDto } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn, formatDuration, formatNumber } from '@/lib/utils';

const ACCESS_META: Record<AssetAccess, { icon: typeof Globe; label: string; hint: string; className: string }> = {
  PUBLIC: { icon: Globe, label: 'Public', hint: 'Delivered from a permanent public URL', className: 'text-success' },
  SIGNED: { icon: KeyRound, label: 'Signed', hint: 'Delivery requires a signed URL', className: 'text-warning' },
  PRIVATE: { icon: Lock, label: 'Private', hint: 'Only reachable through signed or share links', className: 'text-muted-foreground' },
};

export function AccessIcon({ access, className, withLabel }: { access: AssetAccess; className?: string; withLabel?: boolean }) {
  const meta = ACCESS_META[access] ?? ACCESS_META.PRIVATE;
  const Icon = meta.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex items-center gap-1', meta.className, className)} aria-label={`${meta.label} access`} role="img">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          {withLabel ? <span className="text-xs text-foreground">{meta.label}</span> : null}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {meta.label} — {meta.hint}
      </TooltipContent>
    </Tooltip>
  );
}

/** "1920×1080", "1:02:03", "12 pages" … or "—". */
export function assetDimensions(asset: AssetDto): string {
  const parts: string[] = [];
  if (asset.width && asset.height) parts.push(`${formatNumber(asset.width)}×${formatNumber(asset.height)}`);
  if (asset.duration !== null && asset.duration !== undefined && (asset.category === 'VIDEO' || asset.category === 'AUDIO')) {
    parts.push(formatDuration(asset.duration));
  }
  if (asset.pages) parts.push(`${formatNumber(asset.pages)} ${asset.pages === 1 ? 'page' : 'pages'}`);
  return parts.length ? parts.join(' · ') : '—';
}

export function uploaderName(asset: AssetDto): string {
  return asset.uploadedBy ? (asset.uploadedBy.name ?? asset.uploadedBy.email) : '—';
}

export function FavoriteButton({
  asset,
  onToggle,
  className,
  disabled,
}: {
  asset: AssetDto;
  onToggle: (asset: AssetDto) => void;
  className?: string;
  disabled?: boolean;
}) {
  const label = asset.favorite ? `Remove ${asset.filename} from favorites` : `Add ${asset.filename} to favorites`;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-pressed={asset.favorite}
      title={asset.favorite ? 'Remove from favorites' : 'Add to favorites'}
      disabled={disabled}
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(asset);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Star className={cn('size-4', asset.favorite ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground')} />
    </Button>
  );
}
