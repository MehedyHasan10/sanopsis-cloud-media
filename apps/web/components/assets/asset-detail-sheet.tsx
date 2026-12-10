'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AssetDetail } from './asset-detail';
import { isArrowKeyTarget } from './asset-utils';
import { useAssetQuery } from './use-asset';

/**
 * Right-hand sheet with the asset detail (full screen on mobile). With `onNavigate`, shows
 * previous/next buttons and handles ←/→ while focus is not in a control that uses arrow keys.
 */
export function AssetDetailSheet({
  assetId,
  onOpenChange,
  onNavigate,
}: {
  assetId: string | null;
  onOpenChange: (open: boolean) => void;
  onNavigate?: (direction: 'prev' | 'next') => void;
}) {
  // Keep rendering the last asset while the sheet animates out.
  const [lastId, setLastId] = useState(assetId);
  if (assetId && assetId !== lastId) setLastId(assetId);
  const shownId = assetId ?? lastId;
  const open = assetId !== null;
  const asset = useAssetQuery(shownId).data;
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !onNavigate) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isArrowKeyTarget(event.target)) return;
      // Ignore keys while a nested dialog, menu or popover (portalled outside the sheet) has focus.
      const content = contentRef.current;
      const target = event.target instanceof Node ? event.target : null;
      if (!content || (target && target !== document.body && !content.contains(target))) return;
      event.preventDefault();
      onNavigate(event.key === 'ArrowLeft' ? 'prev' : 'next');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onNavigate]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent ref={contentRef} side="right" showCloseButton={false} className="w-full gap-0 p-0 sm:max-w-2xl lg:max-w-3xl">
        <SheetTitle className="sr-only">{asset?.filename ?? 'Asset details'}</SheetTitle>
        <SheetDescription className="sr-only">Preview, metadata, delivery, versions and processing of the selected asset.</SheetDescription>
        <div className="sticky top-0 z-20 flex items-center gap-1 border-b bg-background/95 px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-4">
          {onNavigate ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Previous asset" onClick={() => onNavigate('prev')}>
                    <ChevronLeft />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Previous <Kbd>←</Kbd>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Next asset" onClick={() => onNavigate('next')}>
                    <ChevronRight />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Next <Kbd>→</Kbd>
                </TooltipContent>
              </Tooltip>
            </>
          ) : null}
          <div className="ml-auto flex items-center gap-1">
            {shownId ? (
              <Button asChild variant="ghost" size="sm">
                <Link href={`/media/${shownId}`}>
                  <ExternalLink /> <span className="hidden sm:inline">Open full page</span>
                  <span className="sm:hidden">Full page</span>
                </Link>
              </Button>
            ) : null}
            <SheetClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close">
                <X />
              </Button>
            </SheetClose>
          </div>
        </div>
        <div className="min-w-0 flex-1 p-4 sm:p-6">{shownId ? <AssetDetail assetId={shownId} variant="sheet" /> : null}</div>
      </SheetContent>
    </Sheet>
  );
}
