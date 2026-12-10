import sharp, { Sharp } from 'sharp';
import type { Effect, Gravity, ImageOutputFormat, TransformStep } from '@cloudmedia/shared';
import { mimeForOutput, TransformationError } from '@cloudmedia/shared';

/**
 * Image transformation engine (Sharp/libvips). Pure: bytes in → bytes out. Callers handle
 * loading sources, caching and concurrency. Each chained step is rendered to raw pixels before
 * the next one so the order of operations follows the URL exactly.
 */

export interface EngineLimits {
  maxInputPixels: number;
  maxOutputDimension: number;
  timeoutSeconds: number;
}

export interface RenderRequest {
  /** Encoded source bytes Sharp can read (normalise HEIC/BMP first with `decodeToSharpInput`). */
  source: Buffer;
  sourceFormat: string;
  steps: TransformStep[];
  /** Resolved output format (f_auto already resolved by the caller). */
  format: ImageOutputFormat;
  /** Resolved device pixel ratio. */
  dpr: number;
  /** Overlay/watermark images keyed by public id (already authorised and loaded). */
  overlays: Map<string, Buffer>;
  limits: EngineLimits;
}

export interface RenderResult {
  buffer: Buffer;
  format: ImageOutputFormat;
  mime: string;
  width: number;
  height: number;
}

interface Raw {
  data: Buffer;
  info: { width: number; height: number; channels: 1 | 2 | 3 | 4 };
}

const COMPASS: Record<string, string> = {
  center: 'centre',
  north: 'north',
  south: 'south',
  east: 'east',
  west: 'west',
  north_east: 'northeast',
  north_west: 'northwest',
  south_east: 'southeast',
  south_west: 'southwest',
};

function position(g: Gravity | undefined): string | number {
  if (g === 'auto') return sharp.strategy.attention;
  if (g === 'entropy') return sharp.strategy.entropy;
  return COMPASS[g ?? 'center'] ?? 'centre';
}

function compositeGravity(g: Gravity | undefined, fallback: string): string {
  return g && g !== 'auto' && g !== 'entropy' ? (COMPASS[g] ?? fallback) : fallback;
}

function rgba(hex: string): { r: number; g: number; b: number; alpha: number } {
  const h = hex.replace('#', '');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), alpha: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
}

const SUPPORTS_ALPHA = new Set<ImageOutputFormat>(['png', 'webp', 'avif', 'gif', 'tiff']);

/** Converts formats Sharp's prebuilt libvips cannot decode (HEIC/HEVC, BMP) to raw input. */
export async function decodeToSharpInput(source: Buffer, format: string): Promise<Buffer> {
  if (format === 'bmp') {
    // bmp-js yields ABGR pixels.
    const bmp = (await import('bmp-js')).default as { decode(b: Buffer): { width: number; height: number; data: Buffer } };
    const decoded = bmp.decode(source);
    const rgb = Buffer.alloc(decoded.width * decoded.height * 3);
    for (let i = 0, j = 0; i < decoded.data.length; i += 4, j += 3) {
      rgb[j] = decoded.data[i + 3]!;
      rgb[j + 1] = decoded.data[i + 2]!;
      rgb[j + 2] = decoded.data[i + 1]!;
    }
    return sharp(rgb, { raw: { width: decoded.width, height: decoded.height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
  }
  if (format === 'heic') {
    try {
      await sharp(source).metadata().then((m) => {
        if (!m.width) throw new Error('undecodable');
      });
      return source;
    } catch {
      const decode = (await import('heic-decode')).default as unknown as (o: { buffer: Buffer }) => Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
      const image = await decode({ buffer: source });
      return sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), { raw: { width: image.width, height: image.height, channels: 4 } })
        .png({ compressionLevel: 1 })
        .toBuffer();
    }
  }
  return source;
}

function open(input: Buffer | Raw, limits: EngineLimits, animated = false): Sharp {
  if (Buffer.isBuffer(input)) {
    return sharp(input, { limitInputPixels: limits.maxInputPixels, animated, failOn: 'error', sequentialRead: true }).timeout({ seconds: limits.timeoutSeconds });
  }
  return sharp(input.data, { raw: input.info, limitInputPixels: limits.maxInputPixels }).timeout({ seconds: limits.timeoutSeconds });
}

async function toRaw(pipeline: Sharp): Promise<Raw> {
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { data, info: { width: info.width, height: info.height, channels: info.channels as Raw['info']['channels'] } };
}

function clampDim(n: number, limits: EngineLimits): number {
  return Math.max(1, Math.min(limits.maxOutputDimension, Math.round(n)));
}

/** Target box for a step, resolving fractions, aspect ratio and DPR. */
function targetSize(step: TransformStep, width: number, height: number, dpr: number, limits: EngineLimits): { w?: number; h?: number } {
  const resolve = (v: number | undefined, base: number) => (v === undefined ? undefined : v <= 1 && !Number.isInteger(v) ? v * base : v);
  let w = resolve(step.width, width);
  let h = resolve(step.height, height);
  if (step.aspectRatio) {
    if (w !== undefined && h === undefined) h = w / step.aspectRatio;
    else if (h !== undefined && w === undefined) w = h * step.aspectRatio;
    else if (w === undefined && h === undefined) {
      const current = width / height;
      if (current > step.aspectRatio) {
        h = height;
        w = height * step.aspectRatio;
      } else {
        w = width;
        h = width / step.aspectRatio;
      }
    }
  }
  const scale = dpr;
  return { w: w === undefined ? undefined : clampDim(w * scale, limits), h: h === undefined ? undefined : clampDim(h * scale, limits) };
}

function applyEffects(pipeline: Sharp, effects: Effect[] | undefined): { pipeline: Sharp; pixelate?: number } {
  let pixelate: number | undefined;
  for (const effect of effects ?? []) {
    const v = effect.value ?? 0;
    switch (effect.name) {
      case 'grayscale':
        pipeline = pipeline.grayscale();
        break;
      case 'sepia': {
        const k = v / 100;
        const mix = (sepia: number[], row: number) => sepia.map((s, i) => s * k + (i === row ? 1 - k : 0));
        pipeline = pipeline.recomb([mix([0.393, 0.769, 0.189], 0), mix([0.349, 0.686, 0.168], 1), mix([0.272, 0.534, 0.131], 2)] as [[number, number, number], [number, number, number], [number, number, number]]);
        break;
      }
      case 'blur':
        pipeline = pipeline.blur(Math.max(0.3, v / 20));
        break;
      case 'sharpen':
        pipeline = pipeline.sharpen({ sigma: 0.5 + v / 200 });
        break;
      case 'brightness':
        pipeline = pipeline.modulate({ brightness: Math.max(0.01, 1 + v / 100) });
        break;
      case 'saturation':
        pipeline = pipeline.modulate({ saturation: Math.max(0, 1 + v / 100) });
        break;
      case 'hue':
        pipeline = pipeline.modulate({ hue: v });
        break;
      case 'contrast': {
        const a = Math.max(0, 1 + v / 100);
        pipeline = pipeline.linear(a, 128 * (1 - a));
        break;
      }
      case 'negate':
        pipeline = pipeline.negate({ alpha: false });
        break;
      case 'trim':
        pipeline = pipeline.trim({ threshold: Math.max(1, v) });
        break;
      case 'pixelate':
        pixelate = Math.max(1, v);
        break;
    }
  }
  return { pipeline, pixelate };
}

function opacityMask(opacity: number): sharp.OverlayOptions {
  return { input: Buffer.from([255, 255, 255, Math.round((opacity / 100) * 255)]), raw: { width: 1, height: 1, channels: 4 }, tile: true, blend: 'dest-in' };
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
}

function textSvg(text: NonNullable<TransformStep['text']>, width: number, height: number, dpr: number): Buffer {
  const size = Math.round((text.size ?? 36) * dpr);
  const color = rgba(text.color ?? '#ffffff');
  const g = text.gravity ?? 'center';
  const margin = Math.round(size * 0.5);
  const anchor = g.includes('west') ? 'start' : g.includes('east') ? 'end' : 'middle';
  const x = (anchor === 'start' ? margin : anchor === 'end' ? width - margin : width / 2) + (text.x ?? 0) * dpr;
  const baseline = g.startsWith('north') ? 'hanging' : g.startsWith('south') ? 'text-after-edge' : 'middle';
  const y = (g.startsWith('north') ? margin : g.startsWith('south') ? height - margin : height / 2) + (text.y ?? 0) * dpr;
  const font = escapeXml(text.font ?? 'sans-serif');
  const shadow = `<text x="${x}" y="${y + Math.max(1, size / 18)}" font-family="${font}" font-size="${size}" font-weight="600" text-anchor="${anchor}" dominant-baseline="${baseline}" fill="rgba(0,0,0,0.35)">${escapeXml(text.text)}</text>`;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shadow}<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="600" text-anchor="${anchor}" dominant-baseline="${baseline}" fill="rgb(${color.r},${color.g},${color.b})" fill-opacity="${color.alpha}">${escapeXml(text.text)}</text></svg>`,
  );
}

async function overlayBuffer(buffer: Buffer, targetWidth: number, opacity: number | undefined, limits: EngineLimits): Promise<Buffer> {
  let overlay = open(buffer, limits).rotate().resize({ width: clampDim(targetWidth, limits), withoutEnlargement: false }).ensureAlpha();
  if (opacity !== undefined && opacity < 100) overlay = sharp(await overlay.png().toBuffer()).composite([opacityMask(opacity)]);
  return overlay.png().toBuffer();
}

/** Applies one step to raw pixels and returns raw pixels. */
async function applyStep(input: Raw, step: TransformStep, ctx: { dpr: number; overlays: Map<string, Buffer>; limits: EngineLimits; isLast: boolean; format: ImageOutputFormat }): Promise<Raw> {
  const { limits, dpr } = ctx;
  const background = step.background ? rgba(step.background) : undefined;

  // 1. Orientation (EXIF auto-orientation already happened when the source was decoded)
  if ((typeof step.angle === 'number' && step.angle % 360 !== 0) || step.angle === 'hflip' || step.angle === 'vflip') {
    let oriented = open(input, limits);
    if (step.angle === 'hflip') oriented = oriented.flop();
    else if (step.angle === 'vflip') oriented = oriented.flip();
    else oriented = oriented.rotate(step.angle as number, { background: background ?? { r: 0, g: 0, b: 0, alpha: 0 } });
    input = await toRaw(oriented.ensureAlpha());
  }
  let pipeline = open(input, limits);

  // 2. Geometry
  const { w, h } = targetSize(step, input.info.width, input.info.height, dpr, limits);
  const crop = step.crop ?? (w !== undefined && h !== undefined ? 'fill' : 'scale');
  if (w !== undefined || h !== undefined || step.aspectRatio) {
    switch (crop) {
      case 'scale':
        pipeline = pipeline.resize({ width: w, height: h, fit: w && h ? 'fill' : 'inside' });
        break;
      case 'fit':
        pipeline = pipeline.resize({ width: w, height: h, fit: 'inside' });
        break;
      case 'limit':
        pipeline = pipeline.resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true });
        break;
      case 'fill':
        pipeline = pipeline.resize({ width: w ?? h, height: h ?? w, fit: 'cover', position: position(step.gravity) });
        break;
      case 'thumb':
        pipeline = pipeline.resize({ width: w ?? h, height: h ?? w, fit: 'cover', position: position(step.gravity ?? 'auto') });
        break;
      case 'pad':
        pipeline = pipeline.resize({
          width: w ?? h,
          height: h ?? w,
          fit: 'contain',
          position: position(step.gravity === 'auto' || step.gravity === 'entropy' ? 'center' : step.gravity),
          background: background ?? (SUPPORTS_ALPHA.has(ctx.format) ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 255, g: 255, b: 255, alpha: 1 }),
        });
        break;
      case 'crop': {
        const cw = Math.min(w ?? input.info.width, input.info.width);
        const ch = Math.min(h ?? input.info.height, input.info.height);
        let left: number;
        let top: number;
        if (step.x !== undefined || step.y !== undefined) {
          left = step.x ?? 0;
          top = step.y ?? 0;
        } else {
          const g = step.gravity ?? 'center';
          left = g.includes('west') ? 0 : g.includes('east') ? input.info.width - cw : Math.round((input.info.width - cw) / 2);
          top = g.startsWith('north') ? 0 : g.startsWith('south') ? input.info.height - ch : Math.round((input.info.height - ch) / 2);
        }
        left = Math.max(0, Math.min(left, input.info.width - cw));
        top = Math.max(0, Math.min(top, input.info.height - ch));
        pipeline = pipeline.extract({ left, top, width: cw, height: ch });
        break;
      }
    }
  }

  // 3. Effects
  const effected = applyEffects(pipeline, step.effects);
  pipeline = effected.pipeline;
  let raw = await toRaw(pipeline.ensureAlpha());

  if (effected.pixelate && effected.pixelate > 1) {
    const { width, height } = raw.info;
    const small = await toRaw(open(raw, limits).resize({ width: Math.max(1, Math.round(width / effected.pixelate)), height: Math.max(1, Math.round(height / effected.pixelate)), kernel: 'nearest' }));
    raw = await toRaw(open(small, limits).resize({ width, height, kernel: 'nearest', fit: 'fill' }));
  }

  // 4. Overlays: watermark, image overlay, text
  const composites: sharp.OverlayOptions[] = [];
  const { width: baseW, height: baseH } = raw.info;
  if (step.watermark) {
    const buf = ctx.overlays.get(step.watermark.publicId);
    if (!buf) throw new TransformationError(`Watermark "${step.watermark.publicId}" was not found`);
    const scale = (step.watermark.scale ?? 20) / 100;
    const mark = await overlayBuffer(buf, Math.max(8, baseW * scale), step.watermark.opacity ?? 60, limits);
    const meta = await sharp(mark).metadata();
    const margin = Math.round(Math.min(baseW, baseH) * 0.03);
    const g = step.watermark.gravity ?? 'south_east';
    composites.push({
      input: mark,
      left: Math.max(0, g.includes('west') ? margin : g.includes('east') ? baseW - (meta.width ?? 0) - margin : Math.round((baseW - (meta.width ?? 0)) / 2)),
      top: Math.max(0, g.startsWith('north') ? margin : g.startsWith('south') ? baseH - (meta.height ?? 0) - margin : Math.round((baseH - (meta.height ?? 0)) / 2)),
    });
  }
  if (step.overlay) {
    const buf = ctx.overlays.get(step.overlay.publicId);
    if (!buf) throw new TransformationError(`Overlay "${step.overlay.publicId}" was not found`);
    const width = Math.min(baseW, step.overlay.width ? step.overlay.width * dpr : baseW / 4);
    const layer = await overlayBuffer(buf, width, step.overlay.opacity, limits);
    if (step.overlay.x !== undefined || step.overlay.y !== undefined) {
      composites.push({ input: layer, left: Math.max(0, Math.round((step.overlay.x ?? 0) * dpr)), top: Math.max(0, Math.round((step.overlay.y ?? 0) * dpr)) });
    } else {
      composites.push({ input: layer, gravity: compositeGravity(step.overlay.gravity, 'centre') });
    }
  }
  if (step.text) composites.push({ input: textSvg(step.text, baseW, baseH, dpr), left: 0, top: 0 });
  if (composites.length) {
    // Overlays larger than the base are cropped to fit; Sharp rejects oversize composites.
    for (const c of composites) {
      if (Buffer.isBuffer(c.input)) {
        const m = await sharp(c.input).metadata();
        if ((m.width ?? 0) > baseW || (m.height ?? 0) > baseH) c.input = await sharp(c.input).resize({ width: baseW, height: baseH, fit: 'inside' }).png().toBuffer();
      }
    }
    raw = await toRaw(open(raw, limits).composite(composites));
  }

  // 5. Rounded corners
  if (step.radius !== undefined && step.radius !== 0) {
    const { width, height } = raw.info;
    const r = step.radius === 'max' ? Math.min(width, height) / 2 : Math.min(step.radius * dpr, Math.min(width, height) / 2);
    const mask = step.radius === 'max'
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><ellipse cx="${width / 2}" cy="${height / 2}" rx="${width / 2}" ry="${height / 2}"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="0" y="0" width="${width}" height="${height}" rx="${r}" ry="${r}"/></svg>`;
    raw = await toRaw(open(raw, limits).composite([{ input: Buffer.from(mask), blend: 'dest-in' }]));
  }

  // 6. Border
  if (step.border) {
    const b = Math.round(step.border.width * dpr);
    raw = await toRaw(open(raw, limits).extend({ top: b, bottom: b, left: b, right: b, background: rgba(step.border.color) }));
  }

  // 7. Background fill for transparent pixels
  if (background && crop !== 'pad') raw = await toRaw(open(raw, limits).flatten({ background }).ensureAlpha());
  return raw;
}

function encode(pipeline: Sharp, format: ImageOutputFormat, steps: TransformStep[], quality: number | 'auto' | undefined, hasAlpha: boolean, background?: string): Sharp {
  const flags = new Set(steps.flatMap((s) => s.flags ?? []));
  const auto = quality === 'auto' || quality === undefined;
  const keep = flags.has('keep_metadata');
  if (keep) pipeline = pipeline.keepMetadata();
  if (!SUPPORTS_ALPHA.has(format) && hasAlpha) pipeline = pipeline.flatten({ background: background ? rgba(background) : { r: 255, g: 255, b: 255 } });
  switch (format) {
    case 'jpg':
      return pipeline.jpeg({ quality: auto ? 80 : (quality as number), mozjpeg: true, progressive: true, chromaSubsampling: '4:2:0' });
    case 'png':
      return pipeline.png({ compressionLevel: 9, adaptiveFiltering: true, progressive: flags.has('progressive'), palette: !flags.has('lossless') && !auto ? (quality as number) < 90 : false, quality: auto ? 100 : (quality as number) });
    case 'webp':
      return pipeline.webp({ quality: auto ? 78 : (quality as number), lossless: flags.has('lossless'), effort: 4, smartSubsample: true });
    case 'avif':
      return pipeline.avif({ quality: auto ? 50 : (quality as number), lossless: flags.has('lossless'), effort: 4 });
    case 'gif':
      return pipeline.gif({ effort: 7 });
    case 'tiff':
      return pipeline.tiff({ quality: auto ? 85 : (quality as number), compression: 'jpeg' });
  }
}

function lastDefined<K extends keyof TransformStep>(steps: TransformStep[], key: K): TransformStep[K] | undefined {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]![key] !== undefined) return steps[i]![key];
  return undefined;
}

/** Renders a transformation. Animated GIF/WebP sources stay animated for GIF/WebP output. */
export async function renderImage(req: RenderRequest): Promise<RenderResult> {
  const { limits } = req;
  const meta = await sharp(req.source, { limitInputPixels: req.limits.maxInputPixels }).metadata();
  if (!meta.width || !meta.height) throw new TransformationError('The source image could not be decoded');
  const quality = lastDefined(req.steps, 'quality');
  const background = lastDefined(req.steps, 'background');
  const animated = (meta.pages ?? 1) > 1 && (req.format === 'gif' || req.format === 'webp');

  if (animated) {
    // Animated pipeline: geometry + basic effects only, applied to every frame in one pass.
    let pipeline = open(req.source, limits, true);
    for (const step of req.steps) {
      const { w, h } = targetSize(step, meta.width, meta.pageHeight ?? meta.height, req.dpr, limits);
      if (w || h) pipeline = pipeline.resize({ width: w, height: h, fit: step.crop === 'fill' || step.crop === 'thumb' ? 'cover' : 'inside', withoutEnlargement: step.crop === 'limit' });
      pipeline = applyEffects(pipeline, step.effects).pipeline;
    }
    const { data, info } = await encode(pipeline, req.format, req.steps, quality, true, background).toBuffer({ resolveWithObject: true });
    return { buffer: data, format: req.format, mime: mimeForOutput(req.format), width: info.width, height: info.pageHeight ?? info.height };
  }

  let raw = await toRaw(open(req.source, limits).rotate().ensureAlpha());
  const steps = req.steps.length ? req.steps : [{}];
  for (let i = 0; i < steps.length; i++) {
    raw = await applyStep(raw, steps[i]!, { dpr: i === 0 ? req.dpr : 1, overlays: req.overlays, limits, isLast: i === steps.length - 1, format: req.format });
  }
  const hasAlpha = await hasTransparency(raw);
  const { data, info } = await encode(open(raw, limits), req.format, req.steps, quality, hasAlpha, background).toBuffer({ resolveWithObject: true });
  return { buffer: data, format: req.format, mime: mimeForOutput(req.format), width: info.width, height: info.height };
}

async function hasTransparency(raw: Raw): Promise<boolean> {
  if (raw.info.channels !== 4) return false;
  const stats = await sharp(raw.data, { raw: raw.info }).stats();
  return (stats.channels[3]?.min ?? 255) < 255;
}

/**
 * Chooses the output format: explicit f_ wins; f_auto (or no format with a different requested
 * extension) negotiates with the Accept header, keeping PNG for images with transparency.
 */
export function negotiateFormat(requested: string | undefined, extension: string | undefined, sourceFormat: string, accept: string, sourceHasAlpha: boolean): ImageOutputFormat {
  const outputs: ImageOutputFormat[] = ['jpg', 'png', 'webp', 'avif', 'gif', 'tiff'];
  if (requested && requested !== 'auto' && outputs.includes(requested as ImageOutputFormat)) return requested as ImageOutputFormat;
  if (requested === 'auto') {
    if (/image\/avif/.test(accept)) return 'avif';
    if (/image\/webp/.test(accept)) return 'webp';
    return sourceHasAlpha ? 'png' : 'jpg';
  }
  const ext = extension === 'jpeg' ? 'jpg' : extension;
  if (ext && outputs.includes(ext as ImageOutputFormat)) return ext as ImageOutputFormat;
  if (outputs.includes(sourceFormat as ImageOutputFormat)) return sourceFormat as ImageOutputFormat;
  return sourceHasAlpha ? 'png' : 'jpg';
}
