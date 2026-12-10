/** Multipart upload fields shared by the client and the browser/React upload helpers. */

import { formValue, SignableValue } from './signing.js';
import { buildTransformation, TransformationInput } from './transformation.js';
import type { AssetAccess } from './types.js';

export interface UploadFieldOptions {
  projectId?: string;
  /** Folder path, e.g. `products/shoes`. */
  folder?: string;
  publicId?: string;
  access?: AssetAccess;
  tags?: string[] | string;
  title?: string;
  description?: string;
  altText?: string;
  uploadPreset?: string;
  overwrite?: boolean;
  useFilename?: boolean;
  uniqueFilename?: boolean;
  /** Eager transformations (strings or option objects), sent `;`-separated. */
  eager?: TransformationInput[] | string;
  /** Wait for the malware scan before responding (server default true). */
  wait?: boolean;
}

export interface UploadProgress {
  loaded: number;
  total: number;
  /** 0..1 */
  ratio: number;
}

function eagerValue(eager: UploadFieldOptions['eager']): string | undefined {
  if (eager === undefined || eager === null) return undefined;
  if (typeof eager === 'string') return eager;
  return eager.map((t) => buildTransformation(t)).filter(Boolean).join(';');
}

/** Multipart field values (strings), in a stable order. Fields precede the file part. */
export function uploadFields(options: UploadFieldOptions): Array<[string, string]> {
  const raw: Array<[string, SignableValue]> = [
    ['projectId', options.projectId],
    ['folder', options.folder],
    ['publicId', options.publicId],
    ['access', options.access],
    ['tags', options.tags as SignableValue],
    ['title', options.title],
    ['description', options.description],
    ['altText', options.altText],
    ['uploadPreset', options.uploadPreset],
    ['overwrite', options.overwrite],
    ['useFilename', options.useFilename],
    ['uniqueFilename', options.uniqueFilename],
    ['eager', eagerValue(options.eager)],
    ['wait', options.wait],
  ];
  const out: Array<[string, string]> = [];
  for (const [k, v] of raw) {
    const s = formValue(v);
    if (s !== undefined && s !== '') out.push([k, s]);
  }
  return out;
}

