import { Captions, Eraser, Gauge, ScanSearch, ScanText, ShieldCheck, Tags, Waypoints, type LucideIcon } from 'lucide-react';
import type { JobStatus } from '@cloudmedia/shared';
import type { AiOperation } from '@/lib/api-contract-extensions';

/** Every operation accepted by `POST /assets/:id/ai` (docs/API.md), in display order. */
export const AI_OPERATIONS: readonly AiOperation[] = ['tag', 'caption', 'ocr', 'moderate', 'embed', 'remove_background', 'quality', 'detect'];

export const AI_OPERATION_INFO: Record<AiOperation, { label: string; description: string; icon: LucideIcon }> = {
  tag: {
    label: 'Auto-tagging',
    description: 'Detect objects, scenes and concepts and suggest tags with confidence scores.',
    icon: Tags,
  },
  caption: {
    label: 'Caption & alt text',
    description: 'Describe the image in a sentence you can use as alt text or title.',
    icon: Captions,
  },
  ocr: {
    label: 'Text recognition (OCR)',
    description: 'Extract printed and handwritten text from the image.',
    icon: ScanText,
  },
  moderate: {
    label: 'Content moderation',
    description: 'Classify the image as approved, flagged or rejected with moderation labels.',
    icon: ShieldCheck,
  },
  embed: {
    label: 'Similarity index',
    description: 'Compute an embedding so the image appears in visual similarity search.',
    icon: Waypoints,
  },
  remove_background: {
    label: 'Background removal',
    description: 'Cut out the main subject and save it as a new transparent PNG asset.',
    icon: Eraser,
  },
  quality: {
    label: 'Quality analysis',
    description: 'Score sharpness, exposure and noise and list detected issues.',
    icon: Gauge,
  },
  detect: {
    label: 'Object detection',
    description: 'Locate objects with labels, confidence and bounding boxes.',
    icon: ScanSearch,
  },
};

export const AI_JOB_TYPES = ['ai.analyze', 'ai.remove_background'] as const;
export type AiJobType = (typeof AI_JOB_TYPES)[number];

export function isTerminalStatus(status: JobStatus | undefined): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELLED';
}

export function isAiOperation(value: unknown): value is AiOperation {
  return typeof value === 'string' && (AI_OPERATIONS as readonly string[]).includes(value);
}

/** Operations recorded in a job's params (`{ operations: [...] }`), when present. */
export function jobOperations(params: Record<string, unknown> | null | undefined): AiOperation[] {
  const ops = params?.operations;
  return Array.isArray(ops) ? ops.filter(isAiOperation) : [];
}

// =================================================================================================
// Defensive narrowing of JobDto.result (Record<string, unknown>) into the AiJobResult shape.
// =================================================================================================

export interface ScoredLabel {
  label: string;
  /** 0..1, null when the server did not send one. */
  confidence: number | null;
}

export interface DetectionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ParsedAiResult {
  tags: ScoredLabel[] | null;
  caption: string | null;
  ocr: { text: string; language: string | null } | null;
  moderation: { status: string; labels: ScoredLabel[] } | null;
  quality: { score: number | null; sharpness: number | null; exposure: number | null; noise: number | null; issues: string[] } | null;
  detections: Array<ScoredLabel & { box: DetectionBox | null }> | null;
  removeBackground: { assetId: string | null; publicId: string | null; url: string | null } | null;
  embed: { dimensions: number | null } | null;
  errors: Array<{ operation: string; message: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Confidence as 0..1 (percent values are scaled down). */
function confidence(value: unknown): number | null {
  const n = num(value);
  if (n === null) return null;
  return Math.min(1, Math.max(0, n > 1 ? n / 100 : n));
}

function scoredLabel(value: unknown): ScoredLabel | null {
  if (typeof value === 'string') return str(value) ? { label: value, confidence: null } : null;
  if (!isRecord(value)) return null;
  const label = str(value.label) ?? str(value.name) ?? str(value.tag);
  if (!label) return null;
  return { label, confidence: confidence(value.confidence ?? value.score) };
}

function labelList(value: unknown): ScoredLabel[] {
  return Array.isArray(value) ? value.map(scoredLabel).filter((l): l is ScoredLabel => l !== null) : [];
}

function box(value: unknown): DetectionBox | null {
  if (!isRecord(value)) return null;
  const x = num(value.x);
  const y = num(value.y);
  const width = num(value.width ?? value.w);
  const height = num(value.height ?? value.h);
  return x !== null && y !== null && width !== null && height !== null ? { x, y, width, height } : null;
}

export function parseAiResult(raw: Record<string, unknown> | null | undefined): ParsedAiResult {
  const r = isRecord(raw) ? raw : {};
  const tags = Array.isArray(r.tags) ? labelList(r.tags) : null;
  const caption = str(r.caption);

  let ocr: ParsedAiResult['ocr'] = null;
  if (isRecord(r.ocr)) {
    const text = typeof r.ocr.text === 'string' ? r.ocr.text : '';
    ocr = { text, language: str(r.ocr.language) };
  } else if (typeof r.ocr === 'string') {
    ocr = { text: r.ocr, language: null };
  }

  const moderation = isRecord(r.moderation)
    ? { status: str(r.moderation.status) ?? 'unknown', labels: labelList(r.moderation.labels) }
    : null;

  let quality: ParsedAiResult['quality'] = null;
  if (isRecord(r.quality)) {
    quality = {
      score: num(r.quality.score),
      sharpness: num(r.quality.sharpness),
      exposure: num(r.quality.exposure),
      noise: num(r.quality.noise),
      issues: Array.isArray(r.quality.issues) ? r.quality.issues.filter((i): i is string => typeof i === 'string') : [],
    };
  } else if (num(r.quality) !== null) {
    quality = { score: num(r.quality), sharpness: null, exposure: null, noise: null, issues: [] };
  }

  const detections = Array.isArray(r.detections)
    ? r.detections
        .map((d) => {
          const label = scoredLabel(d);
          return label ? { ...label, box: isRecord(d) ? box(d.box) : null } : null;
        })
        .filter((d): d is ScoredLabel & { box: DetectionBox | null } => d !== null)
    : null;

  const rb = r.removeBackground;
  const removeBackground = isRecord(rb) ? { assetId: str(rb.assetId), publicId: str(rb.publicId), url: str(rb.url) } : null;

  const embed = isRecord(r.embed) ? { dimensions: num(r.embed.dimensions) } : r.embed === true ? { dimensions: null } : null;

  const errors = isRecord(r.errors)
    ? Object.entries(r.errors)
        .map(([operation, message]) => ({ operation, message: typeof message === 'string' ? message : JSON.stringify(message) }))
        .filter((e) => e.message)
    : [];

  return { tags, caption, ocr, moderation, quality, detections, removeBackground, embed, errors };
}

export function hasAnyResult(r: ParsedAiResult): boolean {
  return !!(r.tags || r.caption || r.ocr || r.moderation || r.quality || r.detections || r.removeBackground || r.embed || r.errors.length);
}

/** Scores may arrive as 0..1 or 0..100; returns 0..100. */
export function toPercent(value: number): number {
  return Math.min(100, Math.max(0, value <= 1 ? value * 100 : value));
}

export type ModerationVariant = 'success' | 'warning' | 'destructive' | 'muted';

export function moderationVariant(status: string | null | undefined): ModerationVariant {
  switch ((status ?? '').toLowerCase()) {
    case 'approved':
      return 'success';
    case 'flagged':
    case 'pending':
      return 'warning';
    case 'rejected':
      return 'destructive';
    default:
      return 'muted';
  }
}
