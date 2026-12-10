/**
 * URL transformation grammar shared by the delivery service, API, web studio and SDKs.
 *
 *   transformation := step ("/" step)*
 *   step           := param ("," param)*
 *   param          := key "_" value
 *
 * `parseTransformation` validates and normalises; `serializeTransformation` emits the canonical
 * form (fixed key order), which is used as the derivative cache key. See docs/ARCHITECTURE.md §8.
 */

import { IMAGE_OUTPUT_FORMATS, VIDEO_OUTPUT_FORMATS, AUDIO_OUTPUT_FORMATS } from './formats';

export class TransformationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransformationError';
  }
}

export const GRAVITIES = [
  'auto',
  'entropy',
  'center',
  'north',
  'south',
  'east',
  'west',
  'north_east',
  'north_west',
  'south_east',
  'south_west',
] as const;
export type Gravity = (typeof GRAVITIES)[number];

export const CROP_MODES = ['fill', 'fit', 'limit', 'pad', 'scale', 'crop', 'thumb'] as const;
export type CropMode = (typeof CROP_MODES)[number];

export const EFFECTS = {
  grayscale: { min: 0, max: 0 },
  sepia: { min: 1, max: 100, default: 80 },
  blur: { min: 1, max: 2000, default: 100 },
  sharpen: { min: 1, max: 2000, default: 100 },
  brightness: { min: -99, max: 100, default: 20 },
  contrast: { min: -100, max: 100, default: 20 },
  saturation: { min: -100, max: 100, default: 20 },
  hue: { min: -360, max: 360, default: 90 },
  negate: { min: 0, max: 0 },
  pixelate: { min: 1, max: 200, default: 10 },
  trim: { min: 0, max: 100, default: 10 },
} as const satisfies Record<string, { min: number; max: number; default?: number }>;
export type EffectName = keyof typeof EFFECTS;

export const FLAGS = ['attachment', 'keep_metadata', 'progressive', 'lossless', 'animated', 'no_enlarge'] as const;
export type Flag = (typeof FLAGS)[number];

export const OUTPUT_FORMATS = ['auto', ...IMAGE_OUTPUT_FORMATS, ...VIDEO_OUTPUT_FORMATS, ...AUDIO_OUTPUT_FORMATS, 'm3u8'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const VIDEO_CODECS = ['h264', 'h265', 'vp9', 'av1'] as const;
export const AUDIO_CODECS = ['aac', 'opus', 'mp3', 'none'] as const;
export const TEXT_FONTS = ['sans-serif', 'serif', 'monospace', 'Arial', 'Helvetica', 'Georgia', 'Verdana', 'Courier'] as const;

export interface Effect {
  name: EffectName;
  value?: number;
}

export interface TransformStep {
  width?: number;
  height?: number;
  crop?: CropMode;
  gravity?: Gravity;
  x?: number;
  y?: number;
  aspectRatio?: number;
  quality?: number | 'auto';
  format?: OutputFormat;
  radius?: number | 'max';
  angle?: number | 'auto' | 'hflip' | 'vflip';
  effects?: Effect[];
  background?: string;
  border?: { width: number; color: string };
  watermark?: { publicId: string; gravity?: Gravity; opacity?: number; scale?: number };
  overlay?: { publicId: string; width?: number; gravity?: Gravity; x?: number; y?: number; opacity?: number };
  text?: { text: string; size?: number; color?: string; gravity?: Gravity; font?: string; x?: number; y?: number };
  dpr?: number | 'auto';
  named?: string;
  flags?: Flag[];
  page?: number;
  startOffset?: number;
  endOffset?: number;
  duration?: number;
  videoCodec?: (typeof VIDEO_CODECS)[number];
  audioCodec?: (typeof AUDIO_CODECS)[number];
  bitrate?: number;
  fps?: number;
  streamingProfile?: string;
}

export interface TransformationLimits {
  maxDimension: number;
  maxSteps: number;
  maxLength: number;
}

export const DEFAULT_LIMITS: TransformationLimits = { maxDimension: 8192, maxSteps: 6, maxLength: 600 };

const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  transparent: '#00000000',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  gray: '#808080',
  grey: '#808080',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  indigo: '#4f46e5',
};

// ---------------------------------------------------------------------------------------------
// Value parsers
// ---------------------------------------------------------------------------------------------

function int(key: string, raw: string, min: number, max: number): number {
  if (!/^-?\d{1,6}$/.test(raw)) throw new TransformationError(`${key} must be an integer`);
  const n = Number(raw);
  if (n < min || n > max) throw new TransformationError(`${key} must be between ${min} and ${max}`);
  return n;
}

function decimal(key: string, raw: string, min: number, max: number): number {
  if (!/^-?\d{1,6}(\.\d{1,4})?$/.test(raw)) throw new TransformationError(`${key} must be a number`);
  const n = Number(raw);
  if (n < min || n > max) throw new TransformationError(`${key} must be between ${min} and ${max}`);
  return n;
}

function oneOf<T extends string>(key: string, raw: string, values: readonly T[]): T {
  if (!(values as readonly string[]).includes(raw)) {
    throw new TransformationError(`${key} must be one of: ${values.join(', ')}`);
  }
  return raw as T;
}

function dimension(key: string, raw: string, limits: TransformationLimits): number {
  if (raw.includes('.')) return decimal(key, raw, 0.0001, 1);
  return int(key, raw, 1, limits.maxDimension);
}

export function parseColor(key: string, raw: string): string {
  const named = NAMED_COLORS[raw.toLowerCase()];
  if (named) return named;
  const hex = raw.replace(/^rgb:/i, '').replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) return '#' + [...hex].map((c) => c + c).join('');
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return '#' + hex;
  throw new TransformationError(`${key} must be a hex color (rgb:rrggbb) or a color name`);
}

function serializeColor(color: string): string {
  return 'rgb:' + color.replace(/^#/, '');
}

function overlayId(key: string, raw: string): string {
  // Folders inside overlay ids use ':' because '/' separates chained steps.
  if (!/^[A-Za-z0-9_\-.:]{1,255}$/.test(raw) || raw.includes('..')) {
    throw new TransformationError(`${key} must be a public id (use ':' for folders)`);
  }
  return raw.replace(/:/g, '/');
}

function bitrate(raw: string): number {
  const m = /^(\d{1,6})([km]?)$/i.exec(raw);
  if (!m) throw new TransformationError('br must look like 800k or 2m');
  const unit = (m[2] ?? '').toLowerCase();
  const value = Number(m[1]) * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1);
  if (value < 32_000 || value > 100_000_000) throw new TransformationError('br must be between 32k and 100m');
  return value;
}

function serializeBitrate(value: number): string {
  if (value % 1_000_000 === 0) return `${value / 1_000_000}m`;
  if (value % 1_000 === 0) return `${value / 1_000}k`;
  return String(value);
}

function seconds(key: string, raw: string): number {
  return decimal(key, raw, 0, 86_400);
}

// ---------------------------------------------------------------------------------------------
// Step parsing
// ---------------------------------------------------------------------------------------------

/** Every recognised parameter key. Used to tell transformation segments from folder names. */
export const PARAM_KEYS = new Set([
  'w', 'h', 'c', 'g', 'x', 'y', 'ar', 'q', 'f', 'r', 'a', 'e', 'bg', 'bo',
  'wm', 'wmg', 'wmo', 'wms', 'l', 'lw', 'lg', 'lx', 'ly', 'lo',
  'tx', 'txs', 'txc', 'txg', 'txf', 'txx', 'txy',
  'dpr', 't', 'fl', 'pg', 'so', 'eo', 'du', 'vc', 'ac', 'br', 'fps', 'sp',
]);

function splitParam(param: string): [string, string] {
  const i = param.indexOf('_');
  if (i <= 0 || i === param.length - 1) throw new TransformationError(`Malformed parameter "${param}"`);
  return [param.slice(0, i), param.slice(i + 1)];
}

function parseStep(raw: string, limits: TransformationLimits): TransformStep {
  if (!raw) throw new TransformationError('Empty transformation step');
  const step: TransformStep = {};
  const seen = new Set<string>();
  for (const param of raw.split(',')) {
    const [key, value] = splitParam(param);
    if (!PARAM_KEYS.has(key)) throw new TransformationError(`Unknown parameter "${key}"`);
    if (seen.has(key)) throw new TransformationError(`Duplicate parameter "${key}"`);
    seen.add(key);
    applyParam(step, key, value, limits);
  }
  validateStep(step, seen);
  return step;
}

function applyParam(step: TransformStep, key: string, value: string, limits: TransformationLimits): void {
  switch (key) {
    case 'w':
      step.width = dimension('w', value, limits);
      return;
    case 'h':
      step.height = dimension('h', value, limits);
      return;
    case 'c':
      step.crop = oneOf('c', value, CROP_MODES);
      return;
    case 'g':
      step.gravity = oneOf('g', value, GRAVITIES);
      return;
    case 'x':
      step.x = int('x', value, -limits.maxDimension, limits.maxDimension);
      return;
    case 'y':
      step.y = int('y', value, -limits.maxDimension, limits.maxDimension);
      return;
    case 'ar': {
      const m = /^(\d{1,4}):(\d{1,4})$/.exec(value);
      const ratio = m ? Number(m[1]) / Number(m[2]) : decimal('ar', value, 0.01, 100);
      if (!Number.isFinite(ratio) || ratio < 0.01 || ratio > 100) throw new TransformationError('ar is out of range');
      step.aspectRatio = Math.round(ratio * 10_000) / 10_000;
      return;
    }
    case 'q':
      step.quality = value === 'auto' ? 'auto' : int('q', value, 1, 100);
      return;
    case 'f':
      step.format = oneOf('f', value === 'jpeg' ? 'jpg' : value, OUTPUT_FORMATS);
      return;
    case 'r':
      step.radius = value === 'max' ? 'max' : int('r', value, 0, 4096);
      return;
    case 'a':
      step.angle = value === 'auto' || value === 'hflip' || value === 'vflip' ? value : int('a', value, -360, 360);
      return;
    case 'e':
      step.effects = value.split('.').map(parseEffect);
      if (new Set(step.effects.map((e) => e.name)).size !== step.effects.length) {
        throw new TransformationError('Duplicate effect in one step');
      }
      return;
    case 'bg':
      step.background = parseColor('bg', value);
      return;
    case 'bo': {
      const i = value.indexOf('_');
      if (i <= 0) throw new TransformationError('bo must look like bo_4_rgb:000000');
      step.border = { width: int('bo', value.slice(0, i), 1, 500), color: parseColor('bo', value.slice(i + 1)) };
      return;
    }
    case 'wm':
      step.watermark = { ...step.watermark, publicId: overlayId('wm', value) };
      return;
    case 'wmg':
      step.watermark = { ...(step.watermark as NonNullable<TransformStep['watermark']>), gravity: oneOf('wmg', value, GRAVITIES) };
      return;
    case 'wmo':
      step.watermark = { ...(step.watermark as NonNullable<TransformStep['watermark']>), opacity: int('wmo', value, 1, 100) };
      return;
    case 'wms':
      step.watermark = { ...(step.watermark as NonNullable<TransformStep['watermark']>), scale: int('wms', value, 1, 100) };
      return;
    case 'l':
      step.overlay = { ...step.overlay, publicId: overlayId('l', value) };
      return;
    case 'lw':
      step.overlay = { ...(step.overlay as NonNullable<TransformStep['overlay']>), width: int('lw', value, 1, limits.maxDimension) };
      return;
    case 'lg':
      step.overlay = { ...(step.overlay as NonNullable<TransformStep['overlay']>), gravity: oneOf('lg', value, GRAVITIES) };
      return;
    case 'lx':
      step.overlay = { ...(step.overlay as NonNullable<TransformStep['overlay']>), x: int('lx', value, -limits.maxDimension, limits.maxDimension) };
      return;
    case 'ly':
      step.overlay = { ...(step.overlay as NonNullable<TransformStep['overlay']>), y: int('ly', value, -limits.maxDimension, limits.maxDimension) };
      return;
    case 'lo':
      step.overlay = { ...(step.overlay as NonNullable<TransformStep['overlay']>), opacity: int('lo', value, 1, 100) };
      return;
    case 'tx': {
      let text: string;
      try {
        text = decodeURIComponent(value);
      } catch {
        throw new TransformationError('tx must be URL-encoded text');
      }
      if (!text.trim() || text.length > 200 || /[\u0000-\u001f\u007f]/.test(text)) {
        throw new TransformationError('tx must be 1-200 printable characters');
      }
      step.text = { ...step.text, text };
      return;
    }
    case 'txs':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), size: int('txs', value, 6, 400) };
      return;
    case 'txc':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), color: parseColor('txc', value) };
      return;
    case 'txg':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), gravity: oneOf('txg', value, GRAVITIES) };
      return;
    case 'txf':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), font: oneOf('txf', decodeURIComponent(value), TEXT_FONTS) };
      return;
    case 'txx':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), x: int('txx', value, -limits.maxDimension, limits.maxDimension) };
      return;
    case 'txy':
      step.text = { ...(step.text as NonNullable<TransformStep['text']>), y: int('txy', value, -limits.maxDimension, limits.maxDimension) };
      return;
    case 'dpr':
      step.dpr = value === 'auto' ? 'auto' : decimal('dpr', value, 1, 4);
      return;
    case 't':
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)) throw new TransformationError('t must be a named transformation');
      step.named = value;
      return;
    case 'fl':
      step.flags = [...new Set(value.split('.').map((f) => oneOf('fl', f, FLAGS)))].sort();
      return;
    case 'pg':
      step.page = int('pg', value, 1, 10_000);
      return;
    case 'so':
      step.startOffset = seconds('so', value);
      return;
    case 'eo':
      step.endOffset = seconds('eo', value);
      return;
    case 'du':
      step.duration = decimal('du', value, 0.1, 86_400);
      return;
    case 'vc':
      step.videoCodec = oneOf('vc', value, VIDEO_CODECS);
      return;
    case 'ac':
      step.audioCodec = oneOf('ac', value, AUDIO_CODECS);
      return;
    case 'br':
      step.bitrate = bitrate(value);
      return;
    case 'fps':
      step.fps = decimal('fps', value, 1, 120);
      return;
    case 'sp':
      if (!/^[a-z0-9_]{2,32}$/.test(value)) throw new TransformationError('sp must be a streaming profile name');
      step.streamingProfile = value;
      return;
  }
}

function parseEffect(raw: string): Effect {
  const [name, value] = raw.split(':');
  if (!name || !(name in EFFECTS)) {
    throw new TransformationError(`Unknown effect "${name}". Supported: ${Object.keys(EFFECTS).join(', ')}`);
  }
  const spec = EFFECTS[name as EffectName];
  if (value === undefined || value === '') {
    return 'default' in spec ? { name: name as EffectName, value: spec.default } : { name: name as EffectName };
  }
  if (spec.max === 0) throw new TransformationError(`Effect "${name}" takes no value`);
  return { name: name as EffectName, value: int(`e_${name}`, value, spec.min, spec.max) };
}

function validateStep(step: TransformStep, keys: Set<string>): void {
  const requires = (prefix: string, owner: string, present: unknown) => {
    for (const k of keys) {
      if (k !== owner && k.startsWith(prefix) && !present) {
        throw new TransformationError(`${k} requires ${owner}`);
      }
    }
  };
  requires('wm', 'wm', step.watermark?.publicId);
  requires('l', 'l', step.overlay?.publicId);
  requires('tx', 'tx', step.text?.text);
  if (step.named && keys.size > 1) throw new TransformationError('t (named transformation) must be alone in its step');
  if ((step.x !== undefined || step.y !== undefined) && step.crop !== 'crop') {
    throw new TransformationError('x and y are only valid with c_crop');
  }
  if (step.endOffset !== undefined && step.startOffset !== undefined && step.endOffset <= step.startOffset) {
    throw new TransformationError('eo must be greater than so');
  }
}

/** Parses and validates a transformation string into steps. Throws TransformationError. */
export function parseTransformation(input: string, limits: TransformationLimits = DEFAULT_LIMITS): TransformStep[] {
  if (!input) return [];
  if (input.length > limits.maxLength) throw new TransformationError('Transformation is too long');
  const steps = input.split('/').map((s) => parseStep(s, limits));
  if (steps.length > limits.maxSteps) throw new TransformationError(`At most ${limits.maxSteps} chained steps are allowed`);
  return steps;
}

/** True when a URL path segment is shaped like a transformation (all keys recognised). */
export function isTransformationSegment(segment: string): boolean {
  if (!segment || segment.length > DEFAULT_LIMITS.maxLength) return false;
  return segment.split(',').every((p) => {
    const i = p.indexOf('_');
    return i > 0 && i < p.length - 1 && PARAM_KEYS.has(p.slice(0, i));
  });
}

// ---------------------------------------------------------------------------------------------
// Serialisation (canonical form)
// ---------------------------------------------------------------------------------------------

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10_000) / 10_000);
}

/** Emits a step with keys in a fixed order so equal transformations share one cache entry. */
export function serializeStep(step: TransformStep): string {
  const out: string[] = [];
  const push = (key: string, value: string | number | undefined) => {
    if (value !== undefined && value !== '') out.push(`${key}_${typeof value === 'number' ? num(value) : value}`);
  };
  if (step.named) return `t_${step.named}`;
  push('w', step.width);
  push('h', step.height);
  push('ar', step.aspectRatio);
  push('c', step.crop);
  push('g', step.gravity);
  push('x', step.x);
  push('y', step.y);
  push('pg', step.page);
  push('so', step.startOffset);
  push('eo', step.endOffset);
  push('du', step.duration);
  push('a', step.angle);
  push('r', step.radius);
  if (step.effects?.length) push('e', step.effects.map((e) => (e.value === undefined ? e.name : `${e.name}:${e.value}`)).join('.'));
  if (step.background) push('bg', serializeColor(step.background));
  if (step.border) push('bo', `${step.border.width}_${serializeColor(step.border.color)}`);
  if (step.watermark) {
    push('wm', step.watermark.publicId.replace(/\//g, ':'));
    push('wmg', step.watermark.gravity);
    push('wmo', step.watermark.opacity);
    push('wms', step.watermark.scale);
  }
  if (step.overlay) {
    push('l', step.overlay.publicId.replace(/\//g, ':'));
    push('lw', step.overlay.width);
    push('lg', step.overlay.gravity);
    push('lx', step.overlay.x);
    push('ly', step.overlay.y);
    push('lo', step.overlay.opacity);
  }
  if (step.text) {
    push('tx', encodeURIComponent(step.text.text));
    push('txs', step.text.size);
    if (step.text.color) push('txc', serializeColor(step.text.color));
    push('txg', step.text.gravity);
    if (step.text.font) push('txf', encodeURIComponent(step.text.font));
    push('txx', step.text.x);
    push('txy', step.text.y);
  }
  push('vc', step.videoCodec);
  push('ac', step.audioCodec);
  if (step.bitrate !== undefined) push('br', serializeBitrate(step.bitrate));
  push('fps', step.fps);
  push('sp', step.streamingProfile);
  push('dpr', step.dpr);
  push('q', step.quality);
  push('f', step.format);
  if (step.flags?.length) push('fl', [...step.flags].sort().join('.'));
  return out.join(',');
}

export function serializeTransformation(steps: TransformStep[]): string {
  return steps.map(serializeStep).filter(Boolean).join('/');
}

/** Parse + serialise: the canonical cache key for a transformation string. */
export function canonicalTransformation(input: string, limits: TransformationLimits = DEFAULT_LIMITS): string {
  return serializeTransformation(parseTransformation(input, limits));
}

/** Output format requested by the last step that sets one, if any. */
export function requestedFormat(steps: TransformStep[]): OutputFormat | undefined {
  for (let i = steps.length - 1; i >= 0; i--) {
    const f = steps[i]?.format;
    if (f) return f;
  }
  return undefined;
}

export function hasFlag(steps: TransformStep[], flag: Flag): boolean {
  return steps.some((s) => s.flags?.includes(flag));
}

/** Public ids of every overlay or watermark referenced by the transformation. */
export function referencedPublicIds(steps: TransformStep[]): string[] {
  const ids = new Set<string>();
  for (const s of steps) {
    if (s.watermark?.publicId) ids.add(s.watermark.publicId);
    if (s.overlay?.publicId) ids.add(s.overlay.publicId);
  }
  return [...ids];
}
