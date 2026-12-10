import { HttpException, HttpStatus, UnsupportedMediaTypeException } from '@nestjs/common';
import { open, stat } from 'node:fs/promises';
import { fileTypeFromBuffer, fileTypeFromFile } from 'file-type';
import sharp from 'sharp';
import { extensionOf, formatForExtension, FormatInfo, resolveDetectedFormat } from '@cloudmedia/shared';

export interface InspectionResult {
  format: FormatInfo;
  /** Lower-case extension to use for the stored filename. */
  extension: string;
  width?: number;
  height?: number;
  pages?: number;
  hasAlpha?: boolean;
  metadata: Record<string, unknown>;
}

const TEXT_LIMIT_BYTES = 50 * 1024 * 1024;
const SVG_LIMIT_BYTES = 10 * 1024 * 1024;

async function readHead(path: string, bytes: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function assertUtf8Text(data: Buffer, label: string): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new UnsupportedMediaTypeException(`${label} files must be valid UTF-8 text`);
  }
  if (text.includes('\u0000')) throw new UnsupportedMediaTypeException(`${label} files must not contain binary data`);
  return text;
}

/**
 * SVG is XML with active content. It is stored and served only from the isolated media origin
 * with `Content-Security-Policy: sandbox`; here we additionally reject DTDs/entities (XXE and
 * billion-laughs against the rasteriser) and anything that is not an <svg> document.
 */
export function validateSvg(text: string): void {
  const head = text.slice(0, 4096).replace(/^\uFEFF/, '').trimStart();
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new UnsupportedMediaTypeException('SVG files with DOCTYPE or ENTITY declarations are not allowed');
  if (!/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) throw new UnsupportedMediaTypeException('The file is not a valid SVG document');
  if (!/<\/svg>\s*$/i.test(text.trimEnd())) throw new UnsupportedMediaTypeException('The SVG document is incomplete');
}

/** Formats that have no magic number: validated structurally from their declared extension. */
async function inspectText(path: string, size: number, extension: string): Promise<InspectionResult | null> {
  const format = formatForExtension(extension);
  if (!format || !['svg', 'csv', 'txt', 'json'].includes(format.format)) return null;
  const limit = format.format === 'svg' ? SVG_LIMIT_BYTES : TEXT_LIMIT_BYTES;
  if (size > limit) throw new HttpException(`${format.format.toUpperCase()} files are limited to ${limit / 1024 / 1024} MB`, HttpStatus.PAYLOAD_TOO_LARGE);
  const text = assertUtf8Text(await readHead(path, size), format.format.toUpperCase());
  const metadata: Record<string, unknown> = {};
  if (format.format === 'json') {
    try {
      JSON.parse(text);
    } catch {
      throw new UnsupportedMediaTypeException('The file is not valid JSON');
    }
  } else if (format.format === 'csv') {
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    metadata.rows = lines.length;
    metadata.columns = lines[0]?.split(',').length ?? 0;
  } else if (format.format === 'txt') {
    metadata.lines = text.split(/\r?\n/).length;
  } else if (format.format === 'svg') {
    validateSvg(text);
    try {
      const meta = await sharp(Buffer.from(text), { limitInputPixels: 100_000_000 }).metadata();
      return { format, extension: 'svg', width: meta.width, height: meta.height, metadata: { density: meta.density } };
    } catch {
      return { format, extension: 'svg', metadata: {} };
    }
  }
  return { format, extension: format.format === 'txt' && ['md', 'log', 'text'].includes(extension) ? extension : format.format, metadata };
}

/** BMP header: width at offset 18, height at 22 (signed, negative = top-down). */
function bmpDimensions(head: Buffer): { width: number; height: number } | undefined {
  if (head.length < 26 || head.toString('ascii', 0, 2) !== 'BM') return undefined;
  return { width: Math.abs(head.readInt32LE(18)), height: Math.abs(head.readInt32LE(22)) };
}

/**
 * Determines the real format of an uploaded file from its content. The declared extension is
 * only trusted for text formats (which have no signature) and to disambiguate containers; a
 * file whose content contradicts its extension's category is rejected.
 */
export async function inspectFile(path: string, filename: string, maxInputPixels: number): Promise<InspectionResult> {
  const size = (await stat(path)).size;
  if (size === 0) throw new UnsupportedMediaTypeException('Empty files cannot be uploaded');
  const extension = extensionOf(filename);
  const declared = extension ? formatForExtension(extension) : undefined;
  const detected = await fileTypeFromFile(path);

  let result: InspectionResult | null = null;
  if (detected) {
    const format = resolveDetectedFormat(detected.mime, extension) ?? resolveDetectedFormat(detected.mime, detected.ext);
    if (!format) {
      // Legacy Office files share one container; require a matching extension.
      if (detected.mime === 'application/x-cfb') throw new UnsupportedMediaTypeException('Legacy Office files must use the .doc, .xls or .ppt extension');
      throw new UnsupportedMediaTypeException(`Unsupported file type (${detected.mime})`);
    }
    if (declared && declared.category !== format.category && !(declared.format === 'm4a' && format.format === 'mp4')) {
      throw new UnsupportedMediaTypeException(`The file content (${format.format}) does not match its .${extension} extension`);
    }
    // An .m4a name on an MP4 container holding audio only is audio.
    const finalFormat = declared?.format === 'm4a' && format.format === 'mp4' ? declared : format;
    result = { format: finalFormat, extension: finalFormat.extensions.includes(extension) ? extension : finalFormat.format, metadata: {} };
  } else if (extension) {
    result = await inspectText(path, size, extension);
  }
  if (!result) throw new UnsupportedMediaTypeException('Unsupported or unrecognised file format');

  if (result.format.category === 'IMAGE' && result.format.format !== 'svg') {
    if (result.format.format === 'bmp') {
      const dims = bmpDimensions(await readHead(path, 64));
      if (!dims) throw new UnsupportedMediaTypeException('Corrupt BMP file');
      Object.assign(result, dims);
    } else {
      try {
        const meta = await sharp(path, { limitInputPixels: false, sequentialRead: true }).metadata();
        result.width = meta.autoOrient?.width ?? meta.width;
        result.height = meta.autoOrient?.height ?? meta.height;
        result.pages = meta.pages;
        result.hasAlpha = meta.hasAlpha;
        result.metadata = {
          space: meta.space,
          channels: meta.channels,
          depth: meta.depth,
          density: meta.density,
          orientation: meta.orientation,
          hasProfile: meta.hasProfile,
          isProgressive: meta.isProgressive,
          frames: meta.pages,
        };
      } catch (err) {
        // HEIF/HEVC is decoded by the worker's normaliser; other formats must be readable.
        if (result.format.format !== 'heic') throw new UnsupportedMediaTypeException(`The image could not be decoded: ${(err as Error).message}`);
      }
    }
    if (result.width && result.height) {
      const frames = Math.max(1, result.pages ?? 1);
      if (result.width * result.height > maxInputPixels || result.width * result.height * frames > maxInputPixels * 4) {
        throw new HttpException(`Image dimensions ${result.width}×${result.height} exceed the ${maxInputPixels.toLocaleString('en-US')} pixel limit`, HttpStatus.UNPROCESSABLE_ENTITY);
      }
    }
  }
  return result;
}

/** Detects a format from the first bytes of an object (used for completed multipart uploads). */
export async function detectFromBuffer(head: Buffer, filename: string): Promise<FormatInfo | undefined> {
  const detected = await fileTypeFromBuffer(head);
  const extension = extensionOf(filename);
  if (detected) return resolveDetectedFormat(detected.mime, extension) ?? resolveDetectedFormat(detected.mime, detected.ext);
  return undefined;
}
