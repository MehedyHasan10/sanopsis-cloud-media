/**
 * Transformation Studio state model: plain, serialisable control values that map to and from
 * `TransformStep[]` (the shared transformation grammar, docs/ARCHITECTURE.md §8).
 *
 * Step layout produced by `stateToSteps`:
 *   [t_<named>] / main step (geometry, rotation, effects, radius, background, border, overlays,
 *   dpr, quality, format, flags) / [extra flip steps] / [overlay step]
 * `angle` holds one value per step, so a flip combined with a rotation (or both flips) goes into
 * additional chained steps. When such flip steps exist, the watermark and text overlay move into
 * a trailing step so they are not mirrored.
 */

import {
  EFFECTS,
  IMAGE_OUTPUT_FORMATS,
  TransformationError,
  parseTransformation,
  serializeTransformation,
  type CropMode,
  type EffectName,
  type Flag,
  type Gravity,
  type ImageOutputFormat,
  type TransformStep,
} from '@cloudmedia/shared';

export const ASPECT_PRESETS = ['free', '1:1', '4:3', '3:2', '16:9', '9:16', 'custom'] as const;
export type AspectPreset = (typeof ASPECT_PRESETS)[number];

const ASPECT_VALUES: Record<Exclude<AspectPreset, 'free' | 'custom'>, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:2': 3 / 2,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

export const ASPECT_LABELS: Record<AspectPreset, string> = {
  free: 'Free (original)',
  '1:1': '1:1 Square',
  '4:3': '4:3 Standard',
  '3:2': '3:2 Photo',
  '16:9': '16:9 Widescreen',
  '9:16': '9:16 Story',
  custom: 'Custom…',
};

export const EFFECT_NAMES = Object.keys(EFFECTS) as EffectName[];

export type StudioFormat = 'auto' | ImageOutputFormat;
export type FlipKind = 'hflip' | 'vflip';

export interface EffectSetting {
  enabled: boolean;
  value: number;
}

export interface WatermarkSetting {
  /** Public id with '/' folders (the serializer converts them to ':'). */
  publicId: string;
  /** Display info when picked from the library (unknown when loaded from a string). */
  filename: string | null;
  thumbnailUrl: string | null;
  gravity: Gravity | null;
  opacity: number | null;
  scale: number | null;
}

export interface TextSetting {
  text: string;
  size: number | null;
  color: string | null;
  font: string | null;
  gravity: Gravity | null;
  x: string;
  y: string;
}

export interface BorderSetting {
  /** Text input value (1–500). */
  width: string;
  color: string;
}

export interface StudioState {
  /** Named transformation applied first (`t_<name>`, alone in its own step). */
  named: string | null;
  /** Text input values; '' = not set. */
  width: string;
  height: string;
  aspect: AspectPreset;
  customAspect: string;
  crop: CropMode | null;
  gravity: Gravity | null;
  x: string;
  y: string;
  quality: number | 'auto' | null;
  format: StudioFormat | null;
  dpr: number | 'auto' | null;
  rotation: number | 'auto' | null;
  hflip: boolean;
  vflip: boolean;
  radius: number | 'max' | null;
  effects: Record<EffectName, EffectSetting>;
  /** Hex color (#rrggbb or #rrggbbaa). */
  background: string | null;
  border: BorderSetting | null;
  watermark: WatermarkSetting | null;
  text: TextSetting | null;
  flags: Flag[];
}

export function effectHasValue(name: EffectName): boolean {
  return EFFECTS[name].max !== 0;
}

export function effectDefault(name: EffectName): number {
  const spec = EFFECTS[name];
  return 'default' in spec ? spec.default : 0;
}

function initialEffects(): Record<EffectName, EffectSetting> {
  return Object.fromEntries(EFFECT_NAMES.map((name) => [name, { enabled: false, value: effectDefault(name) }])) as Record<
    EffectName,
    EffectSetting
  >;
}

export function initialStudioState(): StudioState {
  return {
    named: null,
    width: '',
    height: '',
    aspect: 'free',
    customAspect: '',
    crop: null,
    gravity: null,
    x: '',
    y: '',
    quality: null,
    format: null,
    dpr: null,
    rotation: null,
    hflip: false,
    vflip: false,
    radius: null,
    effects: initialEffects(),
    background: null,
    border: null,
    watermark: null,
    text: null,
    flags: [],
  };
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** "16:9" or "1.7778" → ratio; null when empty; NaN when malformed (surfaces as a grammar error). */
export function parseAspect(input: string): number | null {
  const t = input.trim();
  if (!t) return null;
  const m = /^(\d{1,4}):(\d{1,4})$/.exec(t);
  const n = m ? Number(m[1]) / Number(m[2]) : Number(t);
  return Number.isFinite(n) ? round4(n) : Number.NaN;
}

/** '' → undefined; anything else → Number (NaN is kept so validation reports it). */
function optionalNumber(raw: string): number | undefined {
  const t = raw.trim();
  if (t === '') return undefined;
  return Number(t);
}

function isImageFormat(value: string): value is ImageOutputFormat {
  return (IMAGE_OUTPUT_FORMATS as readonly string[]).includes(value);
}

export function stateToSteps(s: StudioState): TransformStep[] {
  const steps: TransformStep[] = [];
  if (s.named) steps.push({ named: s.named });

  const main: TransformStep = {};
  const width = optionalNumber(s.width);
  if (width !== undefined) main.width = width;
  const height = optionalNumber(s.height);
  if (height !== undefined) main.height = height;
  if (s.aspect !== 'free') {
    const ratio = s.aspect === 'custom' ? parseAspect(s.customAspect) : round4(ASPECT_VALUES[s.aspect]);
    if (ratio !== null) main.aspectRatio = ratio;
  }
  if (s.crop) main.crop = s.crop;
  if (s.gravity) main.gravity = s.gravity;
  const x = optionalNumber(s.x);
  if (x !== undefined) main.x = x;
  const y = optionalNumber(s.y);
  if (y !== undefined) main.y = y;

  const flips: FlipKind[] = [];
  if (s.hflip) flips.push('hflip');
  if (s.vflip) flips.push('vflip');
  if (s.rotation !== null && s.rotation !== 0) main.angle = s.rotation;
  else if (flips.length) main.angle = flips.shift();

  if (s.radius !== null) main.radius = s.radius;
  const effects = EFFECT_NAMES.filter((name) => s.effects[name].enabled).map((name) =>
    effectHasValue(name) ? { name, value: s.effects[name].value } : { name },
  );
  if (effects.length) main.effects = effects;
  if (s.background) main.background = s.background;
  if (s.border) main.border = { width: optionalNumber(s.border.width) ?? Number.NaN, color: s.border.color };
  if (s.dpr !== null) main.dpr = s.dpr;
  if (s.quality !== null) main.quality = s.quality;
  if (s.format) main.format = s.format;
  if (s.flags.length) main.flags = [...s.flags].sort();

  const overlays: TransformStep = {};
  if (s.watermark?.publicId) {
    overlays.watermark = { publicId: s.watermark.publicId };
    if (s.watermark.gravity) overlays.watermark.gravity = s.watermark.gravity;
    if (s.watermark.opacity !== null) overlays.watermark.opacity = s.watermark.opacity;
    if (s.watermark.scale !== null) overlays.watermark.scale = s.watermark.scale;
  }
  if (s.text && s.text.text.trim()) {
    const text: NonNullable<TransformStep['text']> = { text: s.text.text };
    if (s.text.size !== null) text.size = s.text.size;
    if (s.text.color) text.color = s.text.color;
    if (s.text.gravity) text.gravity = s.text.gravity;
    if (s.text.font) text.font = s.text.font;
    const tx = optionalNumber(s.text.x);
    if (tx !== undefined) text.x = tx;
    const ty = optionalNumber(s.text.y);
    if (ty !== undefined) text.y = ty;
    overlays.text = text;
  }

  const flipSteps: TransformStep[] = flips.map((angle) => ({ angle }));
  const hasOverlays = Object.keys(overlays).length > 0;
  if (flipSteps.length && hasOverlays) {
    steps.push(main, ...flipSteps, overlays);
  } else {
    Object.assign(main, overlays);
    steps.push(main, ...flipSteps);
  }
  return steps.filter((step) => Object.keys(step).length > 0);
}

export function stateToTransformation(s: StudioState): string {
  return serializeTransformation(stateToSteps(s));
}

const UNSUPPORTED_KEYS: Partial<Record<keyof TransformStep, string>> = {
  overlay: 'image overlay (l_)',
  page: 'page (pg_)',
  startOffset: 'start offset (so_)',
  endOffset: 'end offset (eo_)',
  duration: 'duration (du_)',
  videoCodec: 'video codec (vc_)',
  audioCodec: 'audio codec (ac_)',
  bitrate: 'bitrate (br_)',
  fps: 'frame rate (fps_)',
  streamingProfile: 'streaming profile (sp_)',
};

const FIELD_LABELS: Partial<Record<keyof TransformStep, string>> = {
  width: 'width (w_)',
  height: 'height (h_)',
  aspectRatio: 'aspect ratio (ar_)',
  crop: 'crop mode (c_)',
  gravity: 'gravity (g_)',
  x: 'x offset (x_)',
  y: 'y offset (y_)',
  quality: 'quality (q_)',
  format: 'format (f_)',
  radius: 'radius (r_)',
  angle: 'rotation (a_)',
  background: 'background (bg_)',
  border: 'border (bo_)',
  watermark: 'watermark (wm_)',
  text: 'text overlay (tx_)',
  dpr: 'DPR (dpr_)',
};

function aspectToState(ratio: number): Pick<StudioState, 'aspect' | 'customAspect'> {
  for (const [preset, value] of Object.entries(ASPECT_VALUES) as Array<[AspectPreset, number]>) {
    if (Math.abs(round4(value) - ratio) < 0.0002) return { aspect: preset, customAspect: '' };
  }
  return { aspect: 'custom', customAspect: String(ratio) };
}

export interface LoadedState {
  state: StudioState;
  /** Parts the controls cannot represent (dropped). */
  ignored: string[];
  /** True when the loaded steps were rearranged into the Studio's step layout. */
  normalized: boolean;
}

/** Maps parsed steps back to control values, merging chained steps where possible. */
export function stepsToState(steps: TransformStep[]): LoadedState {
  const s = initialStudioState();
  const ignored: string[] = [];
  const seen = new Set<string>();
  const once = (field: string, label: string, apply: () => void) => {
    if (seen.has(field)) {
      ignored.push(`repeated ${label} in a chained step`);
      return;
    }
    seen.add(field);
    apply();
  };

  steps.forEach((step, index) => {
    if (step.named) {
      if (index === 0 && !s.named) s.named = step.named;
      else ignored.push(`t_${step.named} (named transformations are only supported as the first step)`);
      return;
    }
    for (const key of Object.keys(step) as Array<keyof TransformStep>) {
      const label = FIELD_LABELS[key] ?? key;
      switch (key) {
        case 'width':
          once('width', label, () => (s.width = String(step.width)));
          break;
        case 'height':
          once('height', label, () => (s.height = String(step.height)));
          break;
        case 'aspectRatio':
          once('aspectRatio', label, () => Object.assign(s, aspectToState(step.aspectRatio!)));
          break;
        case 'crop':
          once('crop', label, () => (s.crop = step.crop ?? null));
          break;
        case 'gravity':
          once('gravity', label, () => (s.gravity = step.gravity ?? null));
          break;
        case 'x':
          once('x', label, () => (s.x = String(step.x)));
          break;
        case 'y':
          once('y', label, () => (s.y = String(step.y)));
          break;
        case 'quality':
          once('quality', label, () => (s.quality = step.quality ?? null));
          break;
        case 'format': {
          const f = step.format;
          if (f && (f === 'auto' || isImageFormat(f))) once('format', label, () => (s.format = f));
          else ignored.push(`format f_${f} (not an image output format)`);
          break;
        }
        case 'dpr':
          once('dpr', label, () => (s.dpr = step.dpr ?? null));
          break;
        case 'angle': {
          const a = step.angle;
          if (a === 'hflip') once('hflip', 'horizontal flip (a_hflip)', () => (s.hflip = true));
          else if (a === 'vflip') once('vflip', 'vertical flip (a_vflip)', () => (s.vflip = true));
          else if (a !== undefined) once('rotation', label, () => (s.rotation = a));
          break;
        }
        case 'radius':
          once('radius', label, () => (s.radius = step.radius ?? null));
          break;
        case 'effects':
          for (const effect of step.effects ?? []) {
            once(`e:${effect.name}`, `effect e_${effect.name}`, () => {
              s.effects[effect.name] = { enabled: true, value: effect.value ?? effectDefault(effect.name) };
            });
          }
          break;
        case 'background':
          once('background', label, () => (s.background = step.background ?? null));
          break;
        case 'border':
          once('border', label, () => (s.border = step.border ? { width: String(step.border.width), color: step.border.color } : null));
          break;
        case 'watermark':
          once('watermark', label, () => {
            const wm = step.watermark!;
            s.watermark = {
              publicId: wm.publicId,
              filename: null,
              thumbnailUrl: null,
              gravity: wm.gravity ?? null,
              opacity: wm.opacity ?? null,
              scale: wm.scale ?? null,
            };
          });
          break;
        case 'text':
          once('text', label, () => {
            const t = step.text!;
            s.text = {
              text: t.text,
              size: t.size ?? null,
              color: t.color ?? null,
              font: t.font ?? null,
              gravity: t.gravity ?? null,
              x: t.x === undefined ? '' : String(t.x),
              y: t.y === undefined ? '' : String(t.y),
            };
          });
          break;
        case 'flags':
          s.flags = [...new Set([...s.flags, ...(step.flags ?? [])])].sort();
          break;
        case 'named':
          break;
        default: {
          const description = UNSUPPORTED_KEYS[key];
          if (description) ignored.push(description);
        }
      }
    }
  });

  const normalized = ignored.length === 0 && serializeTransformation(stateToSteps(s)) !== serializeTransformation(steps);
  return { state: s, ignored: [...new Set(ignored)], normalized };
}

export type Validation = { ok: true; steps: TransformStep[] } | { ok: false; message: string };

export function validateTransformation(input: string): Validation {
  try {
    return { ok: true, steps: parseTransformation(input) };
  } catch (err) {
    return { ok: false, message: err instanceof TransformationError || err instanceof Error ? err.message : 'Invalid transformation' };
  }
}

/** Parses a transformation string and maps it to control values. */
export function loadTransformation(input: string): ({ ok: true } & LoadedState) | { ok: false; message: string } {
  const result = validateTransformation(input.trim());
  if (!result.ok) return result;
  return { ok: true, ...stepsToState(result.steps) };
}

/** Which accordion sections currently contribute parameters (for the "active" markers). */
export function activeSections(s: StudioState): Record<string, boolean> {
  return {
    resize: !!(s.width || s.height || s.aspect !== 'free' || s.crop || s.gravity || s.x || s.y),
    quality: s.quality !== null,
    format: s.format !== null || s.dpr !== null,
    rotation: s.rotation !== null || s.hflip || s.vflip,
    radius: s.radius !== null,
    effects: EFFECT_NAMES.some((name) => s.effects[name].enabled),
    background: s.background !== null || s.border !== null,
    watermark: !!s.watermark?.publicId,
    text: !!s.text?.text.trim(),
    flags: s.flags.length > 0,
  };
}

/** `#rrggbb` portion of a stored color, for `<input type="color">`. */
export function colorInputValue(color: string | null | undefined, fallback = '#000000'): string {
  if (!color) return fallback;
  const hex = color.replace(/^#/, '');
  return /^[0-9a-fA-F]{6}/.test(hex) ? `#${hex.slice(0, 6).toLowerCase()}` : fallback;
}
