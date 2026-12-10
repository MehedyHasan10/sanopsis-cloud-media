'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, Minus, Search, X } from 'lucide-react';
import type { Paginated } from '@cloudmedia/shared';
import type { AdminOrganizationDto, AdminProjectDto, DiskUsage } from '@/lib/api-contract-extensions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandLoading } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { TableCell, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/lib/api/client';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatNumber } from '@/lib/utils';

// =================================================================================================
// Units
// =================================================================================================

export const KIB = 1024;
export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;

/** Bytes → editable decimal string in `unit` (e.g. GIB), max 2 decimals; '' for null. */
export function bytesToUnitString(bytes: number | null | undefined, unit: number): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '';
  return String(Math.round((bytes / unit) * 100) / 100);
}

export function unitStringToBytes(value: string, unit: number): number {
  return Math.round(Number(value.trim()) * unit);
}

/** Validates a numeric text input (used by zod refinements on string form fields). */
export function isNumericString(value: string, opts: { min?: number; max?: number; integer?: boolean } = {}): boolean {
  const trimmed = value.trim();
  if (trimmed === '' || !/^-?\d+(\.\d+)?$/.test(trimmed)) return false;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return false;
  if (opts.integer && !Number.isInteger(n)) return false;
  if (opts.min !== undefined && n < opts.min) return false;
  if (opts.max !== undefined && n > opts.max) return false;
  return true;
}

/** "Unlimited" for 0 quotas, otherwise formatted bytes. */
export function formatQuota(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  return bytes <= 0 ? 'Unlimited' : formatBytes(bytes);
}

/** "Unlimited" for 0 counts. */
export function formatLimit(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value <= 0 ? 'Unlimited' : formatNumber(value);
}

export function usagePercent(used: number, quota: number): number | null {
  if (!quota || quota <= 0) return null;
  return Math.max(0, (used / quota) * 100);
}

export function levelIndicatorClass(percent: number | null): string | undefined {
  if (percent === null) return undefined;
  if (percent >= 90) return 'bg-destructive';
  if (percent >= 75) return 'bg-warning';
  return undefined;
}

// =================================================================================================
// URL state
// =================================================================================================

export type UrlPatch = Record<string, string | number | boolean | null | undefined>;

/**
 * Reads and patches query-string state. Uses `history.replaceState`, which the App Router
 * integrates with (useSearchParams re-renders) without a server round trip per filter change.
 * The state argument must be null: passing `history.state` carries Next's `__NA` marker, which
 * makes the router treat the call as internal and skip the useSearchParams update.
 */
export function useUrlState() {
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const get = useCallback((key: string, fallback = ''): string => searchParams.get(key) ?? fallback, [searchParams]);

  const getNumber = useCallback(
    (key: string, fallback: number): number => {
      const raw = searchParams.get(key);
      const n = raw === null ? NaN : Number(raw);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
    },
    [searchParams],
  );

  const set = useCallback(
    (patch: UrlPatch) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined || value === '' || value === false) params.delete(key);
        else params.set(key, String(value));
      }
      const qs = params.toString();
      window.history.replaceState(null, '', qs ? `${pathname}?${qs}` : pathname);
    },
    [searchParams, pathname],
  );

  return { get, getNumber, set, searchParams };
}

// =================================================================================================
// Inputs
// =================================================================================================

/** Search box that commits its (debounced) value through `onChange`. */
export function SearchField({
  value,
  onChange,
  placeholder = 'Search…',
  className,
  label = 'Search',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  label?: string;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const debounced = useDebouncedValue(text, 350);
  // External changes (e.g. "Clear filters") replace the text; our own debounced commits do not.
  if (value !== seen) {
    setSeen(value);
    if (value !== debounced.trim()) setText(value);
  }
  useEffect(() => {
    if (debounced.trim() !== value.trim()) onChange(debounced.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced text
  }, [debounced]);
  return (
    <div className={cn('relative w-full sm:w-72', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        aria-label={label}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        className="h-8 pl-8 pr-8"
      />
      {text ? (
        <button
          type="button"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          aria-label="Clear search"
          onClick={() => {
            setText('');
            onChange('');
          }}
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export interface PickedEntity {
  id: string;
  label: string;
}

interface PickerOption {
  id: string;
  label: string;
  description?: string;
}

/** Searchable server-side picker (Popover + Command). */
function EntityPicker({
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  queryKey,
  fetchOptions,
  className,
  allLabel,
}: {
  value: PickedEntity | null;
  onChange: (value: PickedEntity | null) => void;
  placeholder: string;
  searchPlaceholder: string;
  queryKey: (q: string) => readonly unknown[];
  fetchOptions: (q: string, signal: AbortSignal) => Promise<PickerOption[]>;
  className?: string;
  allLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const debounced = useDebouncedValue(q, 300);
  const options = useQuery({
    queryKey: queryKey(debounced),
    queryFn: ({ signal }) => fetchOptions(debounced, signal),
    enabled: open,
    staleTime: 30_000,
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" role="combobox" aria-expanded={open} className={cn('w-full justify-between font-normal sm:w-56', className)}>
          <span className={cn('truncate', !value && 'text-muted-foreground')}>{value ? value.label : placeholder}</span>
          <ChevronsUpDown className="size-3.5 opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={q} onValueChange={setQ} />
          <CommandList>
            {options.isLoading ? <CommandLoading>Searching…</CommandLoading> : null}
            {options.isError ? <div className="px-3 py-4 text-center text-sm text-destructive">Could not load options</div> : null}
            {!options.isLoading && !options.isError ? <CommandEmpty>No matches</CommandEmpty> : null}
            <CommandGroup>
              <CommandItem
                value="__all__"
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                <Check className={cn('size-4', value ? 'opacity-0' : 'opacity-100')} />
                {allLabel}
              </CommandItem>
              {(options.data ?? []).map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  onSelect={() => {
                    onChange({ id: option.id, label: option.label });
                    setOpen(false);
                  }}
                >
                  <Check className={cn('size-4', value?.id === option.id ? 'opacity-100' : 'opacity-0')} />
                  <div className="min-w-0">
                    <p className="truncate">{option.label}</p>
                    {option.description ? <p className="truncate text-xs text-muted-foreground">{option.description}</p> : null}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function OrganizationPicker({
  value,
  onChange,
  className,
}: {
  value: PickedEntity | null;
  onChange: (value: PickedEntity | null) => void;
  className?: string;
}) {
  return (
    <EntityPicker
      value={value}
      onChange={onChange}
      className={className}
      placeholder="All organizations"
      allLabel="All organizations"
      searchPlaceholder="Search organizations…"
      queryKey={(q) => qk.admin.section('organization-picker', { q })}
      fetchOptions={async (q, signal) => {
        const page = await api.get<Paginated<AdminOrganizationDto>>('/admin/organizations', { query: { q, page: 1, pageSize: 20 }, signal });
        return page.items.map((o) => ({ id: o.id, label: o.name, description: o.slug }));
      }}
    />
  );
}

export function ProjectPicker({
  value,
  onChange,
  organizationId,
  className,
}: {
  value: PickedEntity | null;
  onChange: (value: PickedEntity | null) => void;
  organizationId?: string | null;
  className?: string;
}) {
  return (
    <EntityPicker
      value={value}
      onChange={onChange}
      className={className}
      placeholder="All projects"
      allLabel="All projects"
      searchPlaceholder="Search projects…"
      queryKey={(q) => qk.admin.section('project-picker', { q, organizationId: organizationId ?? null })}
      fetchOptions={async (q, signal) => {
        const page = await api.get<Paginated<AdminProjectDto>>('/admin/projects', {
          query: { q, organizationId: organizationId ?? undefined, page: 1, pageSize: 20 },
          signal,
        });
        return page.items.map((p) => ({ id: p.id, label: p.name, description: `${p.cloudName} · ${p.organization.name}` }));
      }}
    />
  );
}

// =================================================================================================
// Display helpers
// =================================================================================================

/** Used vs quota with a colored bar (0 quota = unlimited). */
export function UsageMeter({ used, quota, className, label }: { used: number; quota: number; className?: string; label?: string }) {
  const percent = usagePercent(used, quota);
  return (
    <div className={cn('min-w-36 space-y-1', className)}>
      <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
        <span className="font-medium text-foreground">{formatBytes(used)}</span>
        <span className="text-muted-foreground">
          {quota > 0 ? `of ${formatBytes(quota)}` : 'Unlimited'}
          {percent !== null ? ` · ${Math.round(percent)}%` : ''}
        </span>
      </div>
      <Progress
        value={percent === null ? 0 : Math.min(100, percent)}
        className={cn('h-1.5', percent === null && 'bg-muted')}
        indicatorClassName={levelIndicatorClass(percent)}
        aria-label={label ?? 'Usage'}
      />
    </div>
  );
}

const DISK_STATUS: Record<DiskUsage['status'], { label: string; variant: 'success' | 'warning' | 'destructive'; bar?: string }> = {
  ok: { label: 'OK', variant: 'success' },
  warning: { label: 'Warning', variant: 'warning', bar: 'bg-warning' },
  critical: { label: 'Critical', variant: 'destructive', bar: 'bg-destructive' },
};

export function DiskStatusBadge({ status }: { status: DiskUsage['status'] }) {
  const s = DISK_STATUS[status] ?? DISK_STATUS.ok;
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

export function DiskBar({ disk }: { disk: DiskUsage }) {
  const s = DISK_STATUS[disk.status] ?? DISK_STATUS.ok;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-mono text-sm" title={disk.path}>
          {disk.path}
        </p>
        <DiskStatusBadge status={disk.status} />
      </div>
      <Progress value={Math.min(100, disk.percent)} indicatorClassName={s.bar} aria-label={`Disk ${disk.path} usage`} />
      <div className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
        <span>
          {formatBytes(disk.usedBytes)} used of {formatBytes(disk.totalBytes)} ({disk.percent.toFixed(1)}%)
        </span>
        <span>{formatBytes(disk.freeBytes)} free</span>
      </div>
    </div>
  );
}

export function SuspendedBadge({ reason }: { reason: string | null }) {
  const badge = <Badge variant="destructive">Suspended</Badge>;
  if (!reason) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-ring">
          {badge}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">Reason: {reason}</TooltipContent>
    </Tooltip>
  );
}

export function YesNo({ value, yes = 'Yes', no = 'No' }: { value: boolean; yes?: string; no?: string }) {
  return value ? (
    <span className="inline-flex items-center gap-1 text-success">
      <Check className="size-4" aria-hidden />
      <span className="sr-only">{yes}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Minus className="size-4" aria-hidden />
      <span className="sr-only">{no}</span>
    </span>
  );
}

export function TableSkeletonRows({ rows = 6, cols }: { rows?: number; cols: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r} className="hover:bg-transparent">
          {Array.from({ length: cols }, (_, c) => (
            <TableCell key={c}>
              <Skeleton className={cn('h-4', c === 0 ? 'w-40' : 'w-16')} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/** Bordered container used around admin tables. */
export function TableCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('overflow-hidden rounded-lg border bg-card', className)}>{children}</div>;
}

/** Toolbar row above tables: stacks on mobile. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center', className)}>{children}</div>;
}

export function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

/** Dialog that requires a free-text reason (suspensions). */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const invalid = reason.trim().length < 3;

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) {
      setReason('');
      setTouched(false);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      setReason('');
      setTouched(false);
      onOpenChange(false);
    } catch {
      /* the caller reports the error; keep the dialog open */
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Label htmlFor="suspend-reason">Reason</Label>
          <Textarea
            id="suspend-reason"
            value={reason}
            maxLength={500}
            rows={3}
            placeholder="Visible to other administrators and recorded in the audit log"
            aria-invalid={touched && invalid}
            onChange={(e) => setReason(e.target.value)}
          />
          {touched && invalid ? <p className="text-sm text-destructive">Enter a reason (at least 3 characters).</p> : null}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" loading={busy}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Warns before leaving the page with unsaved changes. */
export function useUnsavedChangesWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

/** Small "label: value" pair for detail sheets. */
export function DetailRow({ label, children, mono }: { label: ReactNode; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words', mono && 'font-mono text-xs leading-5')}>{children}</dd>
    </div>
  );
}
