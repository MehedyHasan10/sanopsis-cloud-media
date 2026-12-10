/**
 * Upload with a presigned token, with progress. Uses XMLHttpRequest in browsers (fetch cannot
 * report upload progress) and falls back to fetch elsewhere. Never needs the API secret.
 */

import { apiErrorFor, CloudMediaError, ConnectionError } from './errors.js';
import { uploadFields, type UploadFieldOptions, type UploadProgress } from './fields.js';
import { apiBase } from './http.js';
import type { AssetDto, UploadTokenResponse } from './types.js';

export interface TokenUploadOptions {
  /** Token response from your backend (`createUploadToken`) or just the token string. */
  token: UploadTokenResponse | string;
  /** Used when the token response has no `uploadUrl`. */
  apiUrl?: string;
  fields?: UploadFieldOptions;
  filename?: string;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

function target(options: TokenUploadOptions): { url: string; header: string; token: string } {
  const res: UploadTokenResponse = typeof options.token === 'string' ? { token: options.token, expiresAt: '' } : options.token;
  const url = res.uploadUrl ?? (options.apiUrl ? `${apiBase(options.apiUrl)}/upload` : undefined);
  if (!url) throw new CloudMediaError('Upload URL unknown: the token response has no uploadUrl and no apiUrl was given');
  return { url, header: res.header ?? 'X-Upload-Token', token: res.token };
}

function buildForm(file: Blob, options: TokenUploadOptions): FormData {
  const form = new FormData();
  for (const [k, v] of uploadFields(options.fields ?? {})) form.append(k, v);
  form.append('file', file, options.filename ?? (file as File).name ?? 'file');
  return form;
}

function parseError(status: number, text: string, requestId?: string | null) {
  let body: { message?: string; error?: string; requestId?: string; details?: unknown } = {};
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return apiErrorFor(status, body.message || text.slice(0, 500) || `HTTP ${status}`, {
    error: body.error,
    requestId: body.requestId ?? requestId ?? undefined,
    details: body.details,
    body,
  });
}

/** Uploads `file` to CloudMedia with an upload token. Resolves with the created asset. */
export async function uploadWithToken(file: Blob, options: TokenUploadOptions): Promise<AssetDto> {
  const { url, header, token } = target(options);
  const form = buildForm(file, options);
  const total = file.size;
  if (typeof XMLHttpRequest === 'undefined') {
    options.onProgress?.({ loaded: 0, total, ratio: 0 });
    return fetch(url, { method: 'POST', headers: { [header]: token, Accept: 'application/json' }, body: form, signal: options.signal }).then(async (res) => {
      const text = await res.text();
      if (!res.ok) throw parseError(res.status, text, res.headers.get('x-request-id'));
      options.onProgress?.({ loaded: total, total, ratio: 1 });
      return JSON.parse(text) as AssetDto;
    });
  }
  return new Promise<AssetDto>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader(header, token);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (event) => {
      const t = event.lengthComputable ? event.total : total;
      options.onProgress?.({ loaded: event.loaded, total: t, ratio: t ? Math.min(1, event.loaded / t) : 0 });
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          options.onProgress?.({ loaded: total, total, ratio: 1 });
          resolve(JSON.parse(xhr.responseText) as AssetDto);
        } catch (err) {
          reject(new CloudMediaError('Invalid JSON in upload response', { statusCode: xhr.status, cause: err }));
        }
      } else {
        reject(parseError(xhr.status, xhr.responseText, xhr.getResponseHeader('x-request-id')));
      }
    };
    xhr.onerror = () => reject(new ConnectionError('Network error during upload'));
    xhr.onabort = () => reject(new ConnectionError('Upload aborted'));
    if (options.signal) {
      if (options.signal.aborted) return reject(new ConnectionError('Upload aborted'));
      options.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}
