import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import busboy from 'busboy';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { Request } from 'express';
import type { StagedFile, UploadOptions } from './uploads.service';

export interface ParsedMultipart {
  fields: Record<string, string>;
  files: StagedFile[];
}

/**
 * Streams a multipart/form-data body to temporary files, hashing each file on the fly.
 * Enforces file count, per-file size, and field limits while streaming (never buffers files).
 */
export async function parseMultipart(req: Request, options: { tempDir: string; maxFiles: number; maxFileBytes: number; fileField?: string[] }): Promise<ParsedMultipart> {
  const type = req.headers['content-type'] ?? '';
  if (!type.toLowerCase().startsWith('multipart/form-data')) throw new HttpException('Expected multipart/form-data', HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  await mkdir(options.tempDir, { recursive: true, mode: 0o700 });
  const accepted = new Set(options.fileField ?? ['file', 'files', 'files[]']);
  const fields: Record<string, string> = {};
  const files: StagedFile[] = [];
  const pending: Promise<void>[] = [];
  let failure: Error | undefined;

  const parser = busboy({
    headers: req.headers,
    limits: { files: options.maxFiles, fileSize: options.maxFileBytes, fields: 50, fieldSize: 64 * 1024, parts: options.maxFiles + 60 },
    defParamCharset: 'utf8',
  });

  parser.on('field', (name, value) => {
    if (name.length <= 64) fields[name] = value;
  });
  parser.on('file', (name, stream, info) => {
    if (!accepted.has(name) || failure) {
      stream.resume();
      return;
    }
    const path = join(options.tempDir, `upload-${randomUUID()}`);
    const hash = createHash('sha256');
    let size = 0;
    let truncated = false;
    stream.on('limit', () => {
      truncated = true;
    });
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    const staged = { path, filename: (info.filename || 'file').normalize('NFC').slice(0, 255), size: 0, sha256: '' };
    pending.push(
      pipeline(stream, meter, createWriteStream(path, { mode: 0o600 }))
        .then(() => {
          if (truncated) throw new HttpException({ message: `File exceeds the ${options.maxFileBytes} byte limit`, details: { maxBytes: options.maxFileBytes } }, HttpStatus.PAYLOAD_TOO_LARGE);
          staged.size = size;
          staged.sha256 = hash.digest('hex');
          files.push(staged);
        })
        .catch(async (err: Error) => {
          failure ??= err;
          await unlink(path).catch(() => undefined);
        }),
    );
  });
  parser.on('filesLimit', () => {
    failure ??= new BadRequestException(`At most ${options.maxFiles} file(s) per request`);
  });

  try {
    await pipeline(req, parser);
  } catch (err) {
    failure ??= err instanceof Error ? err : new Error(String(err));
  }
  await Promise.all(pending);
  if (failure) {
    await cleanupFiles(files);
    if (failure instanceof HttpException) throw failure;
    throw new BadRequestException(`Malformed upload: ${failure.message}`);
  }
  return { fields, files };
}

export async function cleanupFiles(files: StagedFile[]): Promise<void> {
  await Promise.all(files.map((f) => unlink(f.path).catch(() => undefined)));
}

const truthy = (v: string | undefined) => (v === undefined ? undefined : ['true', '1', 'yes', 'on'].includes(v.toLowerCase()));

/** Reads upload options from form fields (camelCase or Cloudinary-style snake_case). */
export function optionsFromFields(f: Record<string, string>): UploadOptions {
  const pick = (...names: string[]) => names.map((n) => f[n]).find((v) => v !== undefined && v !== '');
  const tags = pick('tags');
  const eager = pick('eager');
  const access = pick('access', 'type')?.toUpperCase();
  return {
    folder: pick('folder'),
    publicId: pick('publicId', 'public_id'),
    access: access === 'UPLOAD' ? 'PUBLIC' : access === 'AUTHENTICATED' ? 'SIGNED' : (access as UploadOptions['access']),
    tags: tags ? tags.split(',') : undefined,
    title: pick('title'),
    description: pick('description'),
    altText: pick('altText', 'alt_text', 'alt'),
    uploadPreset: pick('uploadPreset', 'upload_preset'),
    overwrite: truthy(pick('overwrite')),
    useFilename: truthy(pick('useFilename', 'use_filename')),
    uniqueFilename: truthy(pick('uniqueFilename', 'unique_filename')),
    eager: eager ? eager.split(/[;|]/).map((e) => e.trim()).filter(Boolean) : undefined,
    wait: truthy(pick('wait')),
  };
}
