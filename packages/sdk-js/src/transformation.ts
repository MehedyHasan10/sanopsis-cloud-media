/**
 * Transformation building.
 *
 *   transformation := step ("/" step)*
 *   step           := param ("," param)*
 *   param          := key "_" value
 *
 * `serializeStep` / `serializeTransformation` are copied verbatim (behaviour-wise) from
 * packages/shared/src/transformations.ts: they emit the canonical parameter order that the
 * delivery service uses as its derivative cache key. `buildTransformation` turns friendly
 * option objects (`{ width: 500, crop: 'fill' }`) into that canonical form.
 * See docs/ARCHITECTURE.md §8 for the grammar.
 */

import { TransformationError } from './errors.js';

export const GRAVITIES = ['auto', 'entropy', 'center', 'north', 'south', 'east', 'west', 'north_east', 'north_west', 'south_east', 'south_west'] as const;
export type Gravity = (typeof GRAVITIES)[number];

export const CROP_MODES = ['fill', 'fit', 'limit', 'pad', 'scale', 'crop', 'thumb'] as const;
export type CropMode = (typeof CROP_MODES)[number];

/** Effect names with their default value (used when no value is given, exactly like the server parser). */
export const EFFECTS: Record<string, { max: number; default?: number }> = {
  grayscale: { max: 0 },
  sepia: { max: 100, default: 80 },
  blur: { max: 2000, default: 100 },
  sharpen: { max: 2000, default: 100 },
  brightness: { max: 100, default: 20 },
  contrast: { max: 100, default: 20 },
  saturation: { max: 100, default: 20 },
  hue: { max: 360, default: 90 },
  negate: { max: 0 },
  pixelate: { max: 200, default: 10 },
  trim: { max: 100, default: 10 },
};
export type EffectName = 'grayscale' | 'sepia' | 'blur' | 'sharpen' | 'brightness' | 'contrast' | 'saturation' | 'hue' | 'negate' | 'pixelate' | 'trim';

export const FLAGS = ['attachment', 'keep_metadata', 'progressive', 'lossless', 'animated', 'no_enlarge'] as const;
export type Flag = (typeof FLAGS)[number];

export const VIDEO_CODECS = ['h264', 'h265', 'vp9', 'av1'] as const;
export const AUDIO_CODECS = ['aac', 'opus', 'mp3', 'none'] as const;

export interface Effect {
  name: EffectName;
  value?: number;
}

/** Normalised step, identical to `TransformStep` in packages/shared. */
export interface TransformStep {
  width?: number;
  height?: number;
  crop?: CropMode;
  gravity?: Gravity;
  x?: number;
  y?: number;
  aspectRatio?: number;
  quality?: number | 'auto';
  format?: string;
  radius?: number | 'max';
  angle?: number | 'auto' | 'hflip' | 'vflip';
  effects?: Effect[];
  /** `#rrggbb` or `#rrggbbaa`. */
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

/** An effect as `'blur'`, `'blur:300'` or `{ name: 'blur', value: 300 }`. */
export type EffectInput = EffectName | `${EffectName}:${number}` | string | { name: EffectName | string; value?: number };

/** Friendly transformation options. Every key maps to one URL parameter (see ARCHITECTURE.md §8). */
export interface TransformationOptions {
  /** `w_`: pixels (1-8192) or a 0-1 fraction of the original. */
  width?: number | string;
  /** `h_`: pixels (1-8192) or a 0-1 fraction of the original. */
  height?: number | string;
  /** `c_` */
  crop?: CropMode;
  /** `g_` */
  gravity?: Gravity;
  /** `x_` (only with `crop: 'crop'`). */
  x?: number;
  /** `y_` (only with `crop: 'crop'`). */
  y?: number;
  /** `ar_`: `'16:9'` or a number like `1.5`. */
  aspectRatio?: number | string;
  /** `q_`: 1-100 or `'auto'`. */
  quality?: number | 'auto';
  /** `f_`: output format (`auto`, `webp`, `avif`, `jpg`, `png`, `gif`, `tiff`, `mp4`, …). */
  format?: string;
  /** `r_`: pixels or `'max'`. */
  radius?: number | 'max';
  /** `a_`: degrees, `'auto'`, `'hflip'`, `'vflip'`. */
  angle?: number | 'auto' | 'hflip' | 'vflip';
  /** `e_`: one effect. */
  effect?: EffectInput;
  /** `e_`: several effects (joined with `.`). */
  effects?: EffectInput[];
  /** `bg_`: hex (`#ff0000`, `rgb:ff0000`, `ff0000`, `f00`) or a color name. */
  background?: string;
  /** `bo_`: `{ width: 4, color: 'black' }` or `'4_rgb:000000'`. */
  border?: string | { width: number; color: string };
  /** `wm_` (+ `wmg_`, `wmo_`, `wms_`): public id or options. */
  watermark?: string | { publicId: string; gravity?: Gravity; opacity?: number; scale?: number };
  /** `l_` (+ `lw_`, `lg_`, `lx_`, `ly_`, `lo_`): public id or options. */
  overlay?: string | { publicId: string; width?: number; gravity?: Gravity; x?: number; y?: number; opacity?: number };
  /** `tx_` (+ `txs_`, `txc_`, `txg_`, `txf_`, `txx_`, `txy_`): text or options. */
  text?: string | { text: string; size?: number; color?: string; gravity?: Gravity; font?: string; x?: number; y?: number };
  /** `dpr_`: 1-4 or `'auto'`. */
  dpr?: number | 'auto';
  /** `t_`: named transformation; must be the only option of its step. */
  named?: string;
  /** `fl_`: one flag or a list. */
  flags?: Flag | Flag[] | string | string[];
  /** `pg_`: document page. */
  page?: number;
  /** `so_`: start offset (seconds). */
  startOffset?: number;
  /** `eo_`: end offset (seconds). */
  endOffset?: number;
  /** `du_`: duration (seconds). */
  duration?: number;
  /** `vc_` */
  videoCodec?: (typeof VIDEO_CODECS)[number];
  /** `ac_` */
  audioCodec?: (typeof AUDIO_CODECS)[number];
  /** `br_`: bits per second or `'800k'` / `'2m'`. */
  bitrate?: number | string;
  /** `fps_` */
  fps?: number;
  /** `sp_`: streaming profile name. */
  streamingProfile?: string;
}

/** A raw transformation string, one options object, or a chain of steps. */
export type TransformationInput = string | TransformationOptions | ReadonlyArray<string | TransformationOptions>;

export const TRANSFORMATION_OPTION_KEYS: ReadonlySet<string> = new Set([
  'width', 'height', 'crop', 'gravity', 'x', 'y', 'aspectRatio', 'quality', 'format', 'radius', 'angle',
  'effect', 'effects', 'background', 'border', 'watermark', 'overlay', 'text', 'dpr', 'named', 'flags',
  'page', 'startOffset', 'endOffset', 'duration', 'videoCodec', 'audioCodec', 'bitrate', 'fps', 'streamingProfile',
]);

// ---------------------------------------------------------------------------------------------
// Copied from packages/shared/src/transformations.ts — keep behaviour identical.
// ---------------------------------------------------------------------------------------------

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

/** Normalises a color (`white`, `#fff`, `rgb:ff0000`, `ff000080`) to `#rrggbb[aa]`. */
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

function serializeBitrate(value: number): string {
  if (value % 1_000_000 === 0) return `${value / 1_000_000}m`;
  if (value % 1_000 === 0) return `${value / 1_000}k`;
  return String(value);
}

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10_000) / 10_000);
}

/** Emits a step with keys in the fixed canonical order (identical to the server's serializer). */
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

// ---------------------------------------------------------------------------------------------
// Options → TransformStep
// ---------------------------------------------------------------------------------------------

function toNumber(key: string, value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new TransformationError(`${key} must be a number`);
  return n;
}

function optNumber(key: string, value: unknown): number | undefined {
  return value === undefined || value === null ? undefined : toNumber(key, value);
}

function parseAspectRatio(value: number | string): number {
  if (typeof value === 'string') {
    const m = /^(\d{1,4}):(\d{1,4})$/.exec(value.trim());
    if (m) {
      const ratio = Number(m[1]) / Number(m[2]);
      if (!Number.isFinite(ratio) || ratio <= 0) throw new TransformationError('aspectRatio is out of range');
      return ratio;
    }
  }
  const n = toNumber('aspectRatio', value);
  if (n <= 0) throw new TransformationError('aspectRatio must be positive');
  return n;
}

export function parseEffect(input: EffectInput): Effect {
  let name: string;
  let value: number | undefined;
  if (typeof input === 'string') {
    const i = input.indexOf(':');
    name = i === -1 ? input : input.slice(0, i);
    value = i === -1 || input.slice(i + 1) === '' ? undefined : toNumber(`effect ${name}`, input.slice(i + 1));
  } else if (input && typeof input === 'object') {
    name = String(input.name);
    value = optNumber(`effect ${name}`, input.value);
  } else {
    throw new TransformationError('effect must be a string or { name, value }');
  }
  const spec = EFFECTS[name];
  if (!spec) throw new TransformationError(`Unknown effect "${name}". Supported: ${Object.keys(EFFECTS).join(', ')}`);
  if (value === undefined) return spec.default === undefined ? { name: name as EffectName } : { name: name as EffectName, value: spec.default };
  if (spec.max === 0) throw new TransformationError(`Effect "${name}" takes no value`);
  return { name: name as EffectName, value };
}

function parseBitrate(value: number | string): number {
  if (typeof value === 'number') return value;
  const m = /^(\d{1,9})([km]?)$/i.exec(value.trim());
  if (!m) throw new TransformationError('bitrate must be a number or look like 800k / 2m');
  const unit = (m[2] ?? '').toLowerCase();
  return Number(m[1]) * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1);
}

function compact<T extends object>(obj: T): T {
  for (const key of Object.keys(obj) as Array<keyof T>) if (obj[key] === undefined) delete obj[key];
  return obj;
}

/** Converts friendly options into a normalised step. Throws `TransformationError` on bad input. */
export function toTransformStep(options: TransformationOptions): TransformStep {
  if (!options || typeof options !== 'object') throw new TransformationError('Transformation options must be an object');
  const keys = Object.keys(options).filter((k) => (options as Record<string, unknown>)[k] !== undefined && (options as Record<string, unknown>)[k] !== null);
  for (const key of keys) {
    if (!TRANSFORMATION_OPTION_KEYS.has(key)) throw new TransformationError(`Unknown transformation option "${key}"`);
  }
  const o = options;
  if (o.named !== undefined && o.named !== null) {
    if (keys.length > 1) throw new TransformationError('named (t_) must be the only option in its step');
    return { named: String(o.named) };
  }
  const step: TransformStep = {};
  step.width = optNumber('width', o.width);
  step.height = optNumber('height', o.height);
  if (o.aspectRatio !== undefined && o.aspectRatio !== null) step.aspectRatio = parseAspectRatio(o.aspectRatio);
  step.crop = o.crop ?? undefined;
  step.gravity = o.gravity ?? undefined;
  step.x = optNumber('x', o.x);
  step.y = optNumber('y', o.y);
  step.page = optNumber('page', o.page);
  step.startOffset = optNumber('startOffset', o.startOffset);
  step.endOffset = optNumber('endOffset', o.endOffset);
  step.duration = optNumber('duration', o.duration);
  if (o.angle !== undefined && o.angle !== null) step.angle = o.angle === 'auto' || o.angle === 'hflip' || o.angle === 'vflip' ? o.angle : toNumber('angle', o.angle);
  if (o.radius !== undefined && o.radius !== null) step.radius = o.radius === 'max' ? 'max' : toNumber('radius', o.radius);

  const effects: EffectInput[] = [];
  if (o.effect !== undefined && o.effect !== null) effects.push(o.effect);
  if (o.effects) effects.push(...o.effects);
  if (effects.length) {
    step.effects = effects.map(parseEffect);
    if (new Set(step.effects.map((e) => e.name)).size !== step.effects.length) throw new TransformationError('Duplicate effect in one step');
  }
  if (o.background) step.background = parseColor('background', o.background);
  if (o.border) {
    if (typeof o.border === 'string') {
      const i = o.border.indexOf('_');
      if (i <= 0) throw new TransformationError("border must look like '4_rgb:000000' or { width, color }");
      step.border = { width: toNumber('border', o.border.slice(0, i)), color: parseColor('border', o.border.slice(i + 1)) };
    } else {
      step.border = { width: toNumber('border.width', o.border.width), color: parseColor('border', o.border.color) };
    }
  }
  if (o.watermark) {
    const w = typeof o.watermark === 'string' ? { publicId: o.watermark } : o.watermark;
    if (!w.publicId) throw new TransformationError('watermark.publicId is required');
    step.watermark = compact({ publicId: w.publicId, gravity: w.gravity, opacity: optNumber('watermark.opacity', w.opacity), scale: optNumber('watermark.scale', w.scale) });
  }
  if (o.overlay) {
    const l = typeof o.overlay === 'string' ? { publicId: o.overlay } : o.overlay;
    if (!l.publicId) throw new TransformationError('overlay.publicId is required');
    step.overlay = compact({
      publicId: l.publicId,
      width: optNumber('overlay.width', l.width),
      gravity: l.gravity,
      x: optNumber('overlay.x', l.x),
      y: optNumber('overlay.y', l.y),
      opacity: optNumber('overlay.opacity', l.opacity),
    });
  }
  if (o.text !== undefined && o.text !== null) {
    const t = typeof o.text === 'string' ? { text: o.text } : o.text;
    if (!t.text) throw new TransformationError('text.text is required');
    step.text = compact({
      text: t.text,
      size: optNumber('text.size', t.size),
      color: t.color ? parseColor('text.color', t.color) : undefined,
      gravity: t.gravity,
      font: t.font,
      x: optNumber('text.x', t.x),
      y: optNumber('text.y', t.y),
    });
  }
  step.videoCodec = o.videoCodec ?? undefined;
  step.audioCodec = o.audioCodec ?? undefined;
  if (o.bitrate !== undefined && o.bitrate !== null) step.bitrate = parseBitrate(o.bitrate);
  step.fps = optNumber('fps', o.fps);
  step.streamingProfile = o.streamingProfile ?? undefined;
  if (o.dpr !== undefined && o.dpr !== null) step.dpr = o.dpr === 'auto' ? 'auto' : toNumber('dpr', o.dpr);
  if (o.quality !== undefined && o.quality !== null) step.quality = o.quality === 'auto' ? 'auto' : toNumber('quality', o.quality);
  if (o.format) step.format = o.format.toLowerCase() === 'jpeg' ? 'jpg' : o.format.toLowerCase();
  if (o.flags !== undefined && o.flags !== null) {
    const list = (Array.isArray(o.flags) ? o.flags : String(o.flags).split('.')).map(String).filter(Boolean);
    step.flags = [...new Set(list)].sort() as Flag[];
  }
  return compact(step);
}

/**
 * Builds a transformation string.
 *
 *   buildTransformation({ width: 500, height: 300, crop: 'fill', quality: 'auto' }) // "w_500,h_300,c_fill,q_auto"
 *   buildTransformation([{ width: 800 }, 'e_grayscale'])                            // "w_800/e_grayscale"
 *
 * Option objects are serialised in canonical order; raw strings are passed through unchanged.
 */
export function buildTransformation(input: TransformationInput | undefined | null): string {
  if (input === undefined || input === null) return '';
  if (typeof input === 'string') return input.replace(/^\/+|\/+$/g, '');
  const steps = Array.isArray(input) ? input : [input as TransformationOptions];
  return steps
    .map((s) => (typeof s === 'string' ? s.replace(/^\/+|\/+$/g, '') : serializeStep(toTransformStep(s))))
    .filter(Boolean)
    .join('/');
}
