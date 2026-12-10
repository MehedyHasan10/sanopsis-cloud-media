/** Normalises the many accepted upload inputs into a Blob + filename. */

import { CloudMediaError, ConfigurationError } from './errors.js';
import { getBuiltin } from './crypto.js';

/**
 * Anything `upload()` accepts:
 * - `Blob` / `File` (browsers, Node >= 20)
 * - `ArrayBuffer`, `Uint8Array` / Node `Buffer`, any `ArrayBufferView`
 * - `string`: a local file path (Node.js only)
 * - `ReadableStream<Uint8Array>` or any `AsyncIterable<Uint8Array>` (e.g. Node `fs.createReadStream`):
 *   buffered in memory before sending — pass a path or Blob for very large files.
 */
export type UploadInput = Blob | ArrayBuffer | ArrayBufferView | string | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;

export interface NormalizedFile {
  blob: Blob;
  filename: string;
  size: number;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heic', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', webm: 'video/webm',
  mpeg: 'video/mpeg', mpg: 'video/mpeg', mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', csv: 'text/csv', txt: 'text/plain',
  md: 'text/plain', json: 'application/json', zip: 'application/zip', rar: 'application/vnd.rar', tar: 'application/x-tar',
  gz: 'application/gzip', tgz: 'application/gzip', '7z': 'application/x-7z-compressed',
};

export function guessMimeType(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const ext = dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
  return MIME_BY_EXTENSION[ext] ?? 'application/octet-stream';
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || 'file';
}

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array> {
  return !!value && typeof (value as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function';
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return typeof ReadableStream !== 'undefined' && value instanceof ReadableStream;
}

async function collect(iterable: AsyncIterable<Uint8Array | string>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of iterable) chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
  return chunks;
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array[]> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return chunks;
}

interface NodeFs {
  openAsBlob?: (path: string, options?: { type?: string }) => Promise<Blob>;
  promises: { readFile(path: string): Promise<Uint8Array>; stat(path: string): Promise<{ size: number; isFile(): boolean }> };
}

export async function normalizeUploadInput(input: UploadInput, filename?: string, contentType?: string): Promise<NormalizedFile> {
  if (typeof input === 'string') {
    const fs = getBuiltin('node:fs') as NodeFs | undefined;
    if (!fs) throw new ConfigurationError('Uploading a file path requires Node.js >= 20.16; pass a Blob/File/bytes instead');
    const stat = await fs.promises.stat(input).catch((err: unknown) => {
      throw new CloudMediaError(`Cannot read file "${input}": ${(err as Error).message}`, { cause: err });
    });
    if (!stat.isFile()) throw new CloudMediaError(`"${input}" is not a file`);
    const name = filename ?? basename(input);
    const type = contentType ?? guessMimeType(name);
    // openAsBlob gives a lazily-read, file-backed Blob: large files are never fully buffered.
    const blob = fs.openAsBlob ? await fs.openAsBlob(input, { type }) : new Blob([(await fs.promises.readFile(input)) as BlobPart], { type });
    return { blob, filename: name, size: blob.size };
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    const name = filename ?? ((input as File).name || 'file');
    const blob = contentType && input.type !== contentType ? input.slice(0, input.size, contentType) : input;
    return { blob, filename: name, size: blob.size };
  }
  const name = filename ?? 'file';
  const type = contentType ?? guessMimeType(name);
  if (input instanceof ArrayBuffer) {
    const blob = new Blob([input], { type });
    return { blob, filename: name, size: blob.size };
  }
  if (ArrayBuffer.isView(input)) {
    const view = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const blob = new Blob([view as BlobPart], { type });
    return { blob, filename: name, size: blob.size };
  }
  if (isReadableStream(input) || isAsyncIterable(input)) {
    const chunks = isReadableStream(input) ? await collectStream(input) : await collect(input);
    const streamPath = (input as unknown as { path?: unknown }).path;
    const streamName = filename ?? (typeof streamPath === 'string' && streamPath ? basename(streamPath) : 'file');
    const blob = new Blob(chunks as BlobPart[], { type: contentType ?? guessMimeType(streamName) });
    return { blob, filename: streamName, size: blob.size };
  }
  throw new CloudMediaError('Unsupported upload input: pass a Blob/File, bytes, a stream or (Node.js) a file path');
}
