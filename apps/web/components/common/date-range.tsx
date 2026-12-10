'use client';

import { format, subDays, subMonths, subYears } from 'date-fns';
import { CalendarRange } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** Inclusive date range as `yyyy-MM-dd` strings (sent as `from`/`to` query parameters). */
export interface DateRange {
  from: string;
  to: string;
}

const day = (d: Date) => format(d, 'yyyy-MM-dd');

export const RANGE_PRESETS = [
  { id: '7d', label: 'Last 7 days', range: () => ({ from: day(subDays(new Date(), 6)), to: day(new Date()) }) },
  { id: '30d', label: 'Last 30 days', range: () => ({ from: day(subDays(new Date(), 29)), to: day(new Date()) }) },
  { id: '90d', label: 'Last 90 days', range: () => ({ from: day(subDays(new Date(), 89)), to: day(new Date()) }) },
  { id: '12m', label: 'Last 12 months', range: () => ({ from: day(subMonths(new Date(), 12)), to: day(new Date()) }) },
  { id: '5y', label: 'Last 5 years', range: () => ({ from: day(subYears(new Date(), 5)), to: day(new Date()) }) },
] as const;

export function lastDays(days: number): DateRange {
  return { from: day(subDays(new Date(), days - 1)), to: day(new Date()) };
}

/** ISO timestamps covering whole days, for APIs that expect date-times. */
export function rangeToIso(range: DateRange): { from: string; to: string } {
  return { from: `${range.from}T00:00:00.000Z`, to: `${range.to}T23:59:59.999Z` };
}

export function DateRangeFilter({ value, onChange, className }: { value: DateRange; onChange: (range: DateRange) => void; className?: string }) {
  const active = RANGE_PRESETS.find((p) => {
    const r = p.range();
    return r.from === value.from && r.to === value.to;
  });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn('justify-start gap-2 font-normal', className)}>
          <CalendarRange className="size-4" />
          <span className="truncate">{active ? active.label : `${value.from} → ${value.to}`}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3">
        <div className="grid grid-cols-2 gap-1.5">
          {RANGE_PRESETS.map((preset) => (
            <Button key={preset.id} size="sm" variant={active?.id === preset.id ? 'default' : 'outline'} onClick={() => onChange(preset.range())}>
              {preset.label}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="range-from" className="text-xs">
              From
            </Label>
            <Input
              id="range-from"
              type="date"
              value={value.from}
              max={value.to}
              onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="range-to" className="text-xs">
              To
            </Label>
            <Input
              id="range-to"
              type="date"
              value={value.to}
              min={value.from}
              onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
