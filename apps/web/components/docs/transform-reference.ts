import {
  AUDIO_CODECS,
  buildDeliveryUrl,
  CROP_MODES,
  DEFAULT_LIMITS,
  EFFECTS,
  FLAGS,
  GRAVITIES,
  OUTPUT_FORMATS,
  PARAM_KEYS,
  parseTransformation,
  serializeTransformation,
  TEXT_FONTS,
  VIDEO_CODECS,
  type AssetCategory,
} from '@cloudmedia/shared';
import type { DocsValues } from './docs-values';

export type ParamGroup = 'resize' | 'format' | 'style' | 'overlay' | 'media' | 'document' | 'named' | 'other';

export const PARAM_GROUP_LABELS: Record<ParamGroup, string> = {
  resize: 'Resize & crop',
  format: 'Format & quality',
  style: 'Appearance',
  overlay: 'Overlays, watermarks & text',
  media: 'Video & audio',
  document: 'Documents',
  named: 'Named transformations',
  other: 'Other',
};

export interface ParamDoc {
  key: string;
  group: ParamGroup;
  name: string;
  values: string;
  example?: string;
}

const MAX = DEFAULT_LIMITS.maxDimension;
const list = (values: readonly string[]) => values.join(', ');
const offset = `−${MAX} to ${MAX} px`;

/** Human descriptions; allowed values are derived from the shared constants the parser uses. */
const DESCRIPTIONS: Record<string, Omit<ParamDoc, 'key'>> = {
  w: { group: 'resize', name: 'Width', values: `1–${MAX} px, or a 0–1 fraction of the original`, example: 'w_600' },
  h: { group: 'resize', name: 'Height', values: `1–${MAX} px, or a 0–1 fraction of the original`, example: 'h_0.5' },
  c: { group: 'resize', name: 'Crop / resize mode', values: list(CROP_MODES), example: 'c_fill' },
  g: { group: 'resize', name: 'Gravity (focus point)', values: `${list(GRAVITIES)} — auto picks the most salient region`, example: 'g_auto' },
  x: { group: 'resize', name: 'Crop X offset', values: `${offset}, only with c_crop`, example: 'c_crop,w_400,h_300,x_120,y_40' },
  y: { group: 'resize', name: 'Crop Y offset', values: `${offset}, only with c_crop` },
  ar: { group: 'resize', name: 'Aspect ratio', values: 'W:H (e.g. 16:9) or a decimal 0.01–100', example: 'ar_16:9,c_fill,w_1200' },
  dpr: { group: 'resize', name: 'Device pixel ratio', values: '1–4 or auto (from the DPR client hint)', example: 'dpr_2' },
  q: { group: 'format', name: 'Quality', values: '1–100 or auto', example: 'q_auto' },
  f: { group: 'format', name: 'Output format', values: `${list(OUTPUT_FORMATS)} (jpeg is accepted as jpg)`, example: 'f_avif' },
  fl: { group: 'format', name: 'Flags (combine with ".")', values: list(FLAGS), example: 'fl_progressive.keep_metadata' },
  r: { group: 'style', name: 'Corner radius', values: '0–4096 px, or max for a circle / ellipse', example: 'r_max' },
  a: { group: 'style', name: 'Rotate / flip', values: '−360 to 360 degrees, auto (EXIF orientation), hflip, vflip', example: 'a_90' },
  e: { group: 'style', name: 'Effects (combine with ".")', values: 'name or name:value — see the effects table', example: 'e_grayscale.blur:200' },
  bg: { group: 'style', name: 'Background color', values: 'rgb:rrggbb[aa], rrggbb, rgb shorthand or a basic color name (white, black, transparent…)', example: 'bg_rgb:f1f5f9' },
  bo: { group: 'style', name: 'Border', values: '<width 1–500>_<color>', example: 'bo_4_rgb:000000' },
  wm: { group: 'overlay', name: 'Watermark image', values: 'public id of an image asset; write folders with ":"', example: 'wm_brand:logo,wmg_south_east,wmo_60' },
  wmg: { group: 'overlay', name: 'Watermark gravity', values: list(GRAVITIES) },
  wmo: { group: 'overlay', name: 'Watermark opacity', values: '1–100 (%)' },
  wms: { group: 'overlay', name: 'Watermark scale', values: '1–100 (%)' },
  l: { group: 'overlay', name: 'Image overlay', values: 'public id of an image asset; write folders with ":"', example: 'l_badges:new,lw_120,lg_north_east,lx_16,ly_16' },
  lw: { group: 'overlay', name: 'Overlay width', values: `1–${MAX} px` },
  lg: { group: 'overlay', name: 'Overlay gravity', values: list(GRAVITIES) },
  lx: { group: 'overlay', name: 'Overlay X offset', values: offset },
  ly: { group: 'overlay', name: 'Overlay Y offset', values: offset },
  lo: { group: 'overlay', name: 'Overlay opacity', values: '1–100 (%)' },
  tx: { group: 'overlay', name: 'Text overlay', values: 'URL-encoded text, 1–200 printable characters', example: 'tx_Hello%20world,txs_48,txc_white,txg_south' },
  txs: { group: 'overlay', name: 'Text size', values: '6–400 px' },
  txc: { group: 'overlay', name: 'Text color', values: 'hex (rgb:rrggbb) or a color name' },
  txg: { group: 'overlay', name: 'Text gravity', values: list(GRAVITIES) },
  txf: { group: 'overlay', name: 'Text font', values: list(TEXT_FONTS) },
  txx: { group: 'overlay', name: 'Text X offset', values: offset },
  txy: { group: 'overlay', name: 'Text Y offset', values: offset },
  so: { group: 'media', name: 'Start offset', values: '0–86400 seconds (also picks the frame for video → image)', example: 'so_5' },
  eo: { group: 'media', name: 'End offset', values: '0–86400 seconds, after so', example: 'so_5,eo_20' },
  du: { group: 'media', name: 'Duration', values: '0.1–86400 seconds', example: 'du_15' },
  vc: { group: 'media', name: 'Video codec', values: list(VIDEO_CODECS), example: 'vc_h265' },
  ac: { group: 'media', name: 'Audio codec', values: `${list(AUDIO_CODECS)} (none drops the audio track)`, example: 'ac_opus' },
  br: { group: 'media', name: 'Bitrate', values: '32k–100m bits per second (e.g. 800k, 2m)', example: 'br_800k' },
  fps: { group: 'media', name: 'Frame rate', values: '1–120', example: 'fps_30' },
  sp: { group: 'media', name: 'Streaming profile', values: 'profile name: 2–32 characters (a–z, 0–9, _)' },
  pg: { group: 'document', name: 'Page', values: '1–10000 — renders a PDF page as an image', example: 'pg_2' },
  t: { group: 'named', name: 'Named transformation', values: 'name of a saved transformation (a–z, 0–9, _ and -); must be alone in its step', example: 't_thumbnail' },
};

/** One row per parser key, in the parser's order; unknown future keys still appear. */
export function paramReference(): ParamDoc[] {
  return [...PARAM_KEYS].map((key) => ({ key, ...(DESCRIPTIONS[key] ?? { group: 'other' as const, name: key, values: '—' }) }));
}

export function groupedParams(): Array<{ group: ParamGroup; label: string; params: ParamDoc[] }> {
  const rows = paramReference();
  const order = Object.keys(PARAM_GROUP_LABELS) as ParamGroup[];
  return order
    .map((group) => ({ group, label: PARAM_GROUP_LABELS[group], params: rows.filter((r) => r.group === group) }))
    .filter((g) => g.params.length > 0);
}

export interface EffectDoc {
  name: string;
  range: string;
  defaultValue: number | null;
  example: string;
}

export function effectReference(): EffectDoc[] {
  return Object.entries(EFFECTS).map(([name, spec]) => {
    const takesValue = spec.max !== 0 || spec.min !== 0;
    const defaultValue = 'default' in spec && typeof spec.default === 'number' ? spec.default : null;
    return {
      name,
      range: takesValue ? `${spec.min} to ${spec.max}` : 'no value',
      defaultValue,
      example: takesValue ? `e_${name}:${defaultValue ?? spec.max}` : `e_${name}`,
    };
  });
}

/** Canonical form of a fragment, or null when the fragment alone is not a valid transformation. */
export function canonicalOrNull(input: string): string | null {
  try {
    return serializeTransformation(parseTransformation(input));
  } catch {
    return null;
  }
}

export interface TransformExample {
  title: string;
  description: string;
  input: string;
  category: AssetCategory;
  publicId: string;
  extension: string;
}

export const TRANSFORM_EXAMPLES: TransformExample[] = [
  {
    title: 'Smart square thumbnail',
    description: 'Fill a 400×400 box around the most interesting region and let the server pick the best format and quality for the browser.',
    input: 'c_fill,w_400,h_400,g_auto,f_auto,q_auto',
    category: 'IMAGE',
    publicId: 'products/red-sneaker',
    extension: 'jpg',
  },
  {
    title: 'Chained steps',
    description: 'Crop to 16:9, then adjust brightness and contrast, then encode as WebP. Steps separated by "/" run left to right.',
    input: 'w_1600,ar_16:9,c_fill,g_auto/e_brightness:10.contrast:15/q_80,f_webp',
    category: 'IMAGE',
    publicId: 'banners/summer',
    extension: 'webp',
  },
  {
    title: 'Watermark',
    description: 'Limit the size, then stamp the brand/logo asset in the bottom-right corner at 60% opacity.',
    input: 'w_1200,c_limit/wm_brand:logo,wmg_south_east,wmo_60,wms_20',
    category: 'IMAGE',
    publicId: 'products/red-sneaker',
    extension: 'jpg',
  },
  {
    title: 'Text overlay',
    description: 'Square social card with a caption. Text is URL-encoded; colors are normalised to rgb: hex.',
    input: 'w_1080,h_1080,c_fill/tx_Summer%20Sale,txs_72,txc_white,txg_south,txy_80,txf_Georgia',
    category: 'IMAGE',
    publicId: 'social/launch-post',
    extension: 'jpg',
  },
  {
    title: 'Round avatar with a border',
    description: 'Face-aware thumbnail cropped to a circle with a 4 px indigo border, as PNG to keep the transparent corners.',
    input: 'w_200,h_200,c_thumb,g_auto,r_max,bo_4_rgb:4f46e5,f_png',
    category: 'IMAGE',
    publicId: 'team/ada',
    extension: 'png',
  },
  {
    title: 'Video poster frame',
    description: 'Requesting an image extension from a video returns a still frame (here at 3 s).',
    input: 'so_3,w_640,c_limit',
    category: 'VIDEO',
    publicId: 'promo/launch',
    extension: 'jpg',
  },
  {
    title: 'Trimmed, re-encoded clip',
    description: 'Seconds 5–20 at 1280 px wide in H.264/AAC at 2 Mbit/s. Video renditions render in the background: the first request answers 202 until the file is ready.',
    input: 'so_5,eo_20,w_1280,vc_h264,ac_aac,br_2m',
    category: 'VIDEO',
    publicId: 'promo/launch',
    extension: 'mp4',
  },
  {
    title: 'PDF page preview',
    description: 'Render page 2 of a PDF as an 800 px wide PNG.',
    input: 'pg_2,w_800',
    category: 'DOCUMENT',
    publicId: 'catalogs/spring',
    extension: 'png',
  },
];

export interface EvaluatedExample extends TransformExample {
  canonical: string | null;
  url: string | null;
  error: string | null;
}

/** Validates an example with the real parser and builds its delivery URL from the canonical form. */
export function evaluateExample(example: TransformExample, v: DocsValues): EvaluatedExample {
  try {
    const canonical = serializeTransformation(parseTransformation(example.input));
    const url = buildDeliveryUrl({ ...v.delivery, category: example.category, publicId: example.publicId, extension: example.extension, transformation: canonical });
    return { ...example, canonical, url, error: null };
  } catch (err) {
    return { ...example, canonical: null, url: null, error: err instanceof Error ? err.message : String(err) };
  }
}
