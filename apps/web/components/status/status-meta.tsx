import { CircleAlert, CircleCheck, CircleMinus, CircleX, Wrench, type LucideIcon } from 'lucide-react';
import type { AiOperation, ComponentStatus, HealthReport, SystemStatus } from '@/lib/api-contract-extensions';
import { cn } from '@/lib/utils';

export type Tone = 'success' | 'warning' | 'destructive' | 'info' | 'muted';

export const TONE_TEXT: Record<Tone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
  info: 'text-info',
  muted: 'text-muted-foreground',
};

export const TONE_SURFACE: Record<Tone, string> = {
  success: 'border-success/30 bg-success/10',
  warning: 'border-warning/30 bg-warning/10',
  destructive: 'border-destructive/30 bg-destructive/10',
  info: 'border-info/30 bg-info/10',
  muted: 'border-border bg-muted/60',
};

export type OverallStatus = SystemStatus['status'];

export const OVERALL: Record<OverallStatus, { label: string; description: string; tone: Tone; icon: LucideIcon }> = {
  operational: { label: 'All systems operational', description: 'Every component is working normally.', tone: 'success', icon: CircleCheck },
  degraded: { label: 'Degraded performance', description: 'Some components are slower than usual or partially impaired.', tone: 'warning', icon: CircleAlert },
  partial_outage: { label: 'Partial outage', description: 'Some components are unavailable. Others keep working.', tone: 'warning', icon: CircleAlert },
  major_outage: { label: 'Major outage', description: 'Core components are unavailable. We are working on it.', tone: 'destructive', icon: CircleX },
  maintenance: { label: 'Under maintenance', description: 'Scheduled maintenance is in progress.', tone: 'info', icon: Wrench },
};

export const COMPONENT: Record<ComponentStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  operational: { label: 'Operational', tone: 'success', icon: CircleCheck },
  degraded: { label: 'Degraded', tone: 'warning', icon: CircleAlert },
  outage: { label: 'Outage', tone: 'destructive', icon: CircleX },
  maintenance: { label: 'Maintenance', tone: 'info', icon: Wrench },
  disabled: { label: 'Disabled', tone: 'muted', icon: CircleMinus },
};

export type CheckStatus = HealthReport['checks'][string]['status'];

export const CHECK: Record<CheckStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  up: { label: 'Operational', tone: 'success', icon: CircleCheck },
  down: { label: 'Down', tone: 'destructive', icon: CircleX },
  disabled: { label: 'Disabled', tone: 'muted', icon: CircleMinus },
};

/** Friendly names for the dependency checks reported by GET /health. */
export const CHECK_LABELS: Record<string, { name: string; description: string }> = {
  database: { name: 'Database', description: 'PostgreSQL — metadata, accounts and settings' },
  redis: { name: 'Cache & queues', description: 'Redis — rate limits, caches and background jobs' },
  storage: { name: 'Object storage', description: 'Original files and generated renditions' },
  scanner: { name: 'Malware scanner', description: 'ClamAV scanning of every upload' },
};

export function checkLabel(key: string): { name: string; description: string | null } {
  const known = CHECK_LABELS[key];
  if (known) return known;
  const name = key.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return { name, description: null };
}

type BooleanCapability = Exclude<keyof SystemStatus['capabilities'], 'aiOperations'>;

/** Typed against SystemStatus so a new capability fails compilation until it has a label. */
export const CAPABILITY_LABELS: Record<BooleanCapability, { name: string; description: string }> = {
  uploads: { name: 'Uploads', description: 'Single, bulk, browser and resumable uploads' },
  transformations: { name: 'Image transformations', description: 'On-the-fly resize, crop, format and effects' },
  videoProcessing: { name: 'Video processing', description: 'Transcoding, HLS streaming and thumbnails' },
  documentProcessing: { name: 'Document processing', description: 'PDF previews, pages and compression' },
  officeConversion: { name: 'Office conversion', description: 'Word, Excel and PowerPoint to PDF' },
  malwareScanning: { name: 'Malware scanning', description: 'Every upload is scanned before delivery' },
  ai: { name: 'AI features', description: 'Tagging, captions, OCR and more' },
  registration: { name: 'Self-service sign-up', description: 'New accounts can register' },
  publicDelivery: { name: 'Public delivery', description: 'Media is served from the delivery origin' },
};

export const AI_OPERATION_LABELS: Record<AiOperation, string> = {
  tag: 'Auto-tagging',
  caption: 'Captions',
  ocr: 'Text recognition (OCR)',
  moderate: 'Moderation',
  embed: 'Similarity search',
  remove_background: 'Background removal',
  quality: 'Quality scoring',
  detect: 'Object detection',
};

export function StatusPill({ label, tone, className }: { label: string; tone: Tone; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium', TONE_SURFACE[tone], TONE_TEXT[tone], className)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {label}
    </span>
  );
}

/** "3d 4h", "5h 12m", "42m", "30s". */
export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(seconds)}s`;
}
