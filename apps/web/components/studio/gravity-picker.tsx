'use client';

import type { ReactNode } from 'react';
import type { Gravity } from '@cloudmedia/shared';
import { cn } from '@/lib/utils';

const GRID: Gravity[] = ['north_west', 'north', 'north_east', 'west', 'center', 'east', 'south_west', 'south', 'south_east'];

const LABELS: Record<Gravity, string> = {
  auto: 'Auto (attention)',
  entropy: 'Entropy (most detail)',
  center: 'Center',
  north: 'Top',
  south: 'Bottom',
  east: 'Right',
  west: 'Left',
  north_east: 'Top right',
  north_west: 'Top left',
  south_east: 'Bottom right',
  south_west: 'Bottom left',
};

export function gravityLabel(gravity: Gravity | null | undefined): string {
  return gravity ? LABELS[gravity] : 'Not set';
}

/**
 * 3×3 compass grid plus the smart gravities (`auto`, `entropy`). Clicking the selected cell clears
 * the value. Rendered as a radio group so it is keyboard operable.
 */
export function GravityPicker({
  value,
  onChange,
  label,
  allowSmart = true,
  disabled,
}: {
  value: Gravity | null;
  onChange: (value: Gravity | null) => void;
  label: string;
  allowSmart?: boolean;
  disabled?: boolean;
}) {
  const option = (g: Gravity, content: ReactNode, className?: string) => {
    const selected = value === g;
    return (
      <button
        key={g}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={LABELS[g]}
        title={LABELS[g]}
        disabled={disabled}
        onClick={() => onChange(selected ? null : g)}
        className={cn(
          'flex items-center justify-center rounded-md border text-xs font-medium transition-colors outline-none',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
          selected ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent hover:text-accent-foreground',
          className,
        )}
      >
        {content}
      </button>
    );
  };

  return (
    <div className="flex flex-wrap items-start gap-3" role="radiogroup" aria-label={label}>
      <div className="grid grid-cols-3 gap-1">
        {GRID.map((g) => option(g, <span aria-hidden className={cn('size-1.5 rounded-full', value === g ? 'bg-primary-foreground' : 'bg-muted-foreground/60')} />, 'size-8'))}
      </div>
      {allowSmart ? (
        <div className="flex flex-col gap-1">
          {option('auto', 'Auto', 'h-8 px-3')}
          {option('entropy', 'Entropy', 'h-8 px-3')}
        </div>
      ) : null}
      <p className="basis-full text-xs text-muted-foreground">
        {gravityLabel(value)}
        {value ? ' · click again to clear' : null}
      </p>
    </div>
  );
}
