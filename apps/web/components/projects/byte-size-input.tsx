'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export const BYTE_UNITS = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 } as const;
export type ByteUnit = keyof typeof BYTE_UNITS;

interface Parts {
  amount: string;
  unit: ByteUnit;
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Splits a byte count into the largest unit that keeps the amount >= 1. */
export function splitBytes(bytes: number | null, units: readonly ByteUnit[], fallback: ByteUnit): Parts {
  if (bytes === null || !Number.isFinite(bytes)) return { amount: '', unit: fallback };
  if (bytes === 0) return { amount: '0', unit: fallback };
  const sorted = [...units].sort((a, b) => BYTE_UNITS[b] - BYTE_UNITS[a]);
  for (const unit of sorted) {
    const value = bytes / BYTE_UNITS[unit];
    if (value >= 1) return { amount: round(value), unit };
  }
  const smallest = sorted[sorted.length - 1] ?? fallback;
  return { amount: round(bytes / BYTE_UNITS[smallest]), unit: smallest };
}

function joinBytes({ amount, unit }: Parts): number | null {
  if (amount.trim() === '') return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * BYTE_UNITS[unit]);
}

/**
 * Number + unit input for byte quantities. `value` is bytes (null = empty). The displayed unit is
 * chosen from the value; editing emits bytes rounded to an integer.
 */
export function ByteSizeInput({
  id,
  value,
  onChange,
  units = ['MB', 'GB', 'TB'],
  defaultUnit = 'GB',
  placeholder,
  disabled,
  invalid,
  className,
  'aria-describedby': describedBy,
}: {
  id?: string;
  value: number | null;
  onChange: (bytes: number | null) => void;
  units?: readonly ByteUnit[];
  defaultUnit?: ByteUnit;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  'aria-describedby'?: string;
}) {
  const [parts, setParts] = useState<Parts>(() => splitBytes(value, units, defaultUnit));
  const [synced, setSynced] = useState<number | null>(value);

  // Re-derive the displayed amount when the value changes from outside (form reset, server data).
  if (!Object.is(value, synced)) {
    setSynced(value);
    if (!Object.is(joinBytes(parts), value)) setParts(splitBytes(value, units, defaultUnit));
  }

  const emit = (next: Parts) => {
    setParts(next);
    const bytes = joinBytes(next);
    setSynced(bytes);
    onChange(bytes);
  };

  return (
    <div className={cn('flex w-full', className)}>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        value={parts.amount}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="rounded-r-none tabular-nums"
        onChange={(e) => emit({ amount: e.target.value, unit: parts.unit })}
      />
      <Select value={parts.unit} onValueChange={(unit) => emit({ amount: parts.amount, unit: unit as ByteUnit })} disabled={disabled}>
        <SelectTrigger className="w-[76px] shrink-0 rounded-l-none border-l-0" aria-label="Unit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {units.map((unit) => (
            <SelectItem key={unit} value={unit}>
              {unit}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
