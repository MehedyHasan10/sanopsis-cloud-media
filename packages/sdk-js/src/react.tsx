'use client';
/**
 * @cloudmedia/sdk/react — React components and hooks.
 *
 *   <CloudMediaProvider mediaUrl="https://media.example.com" cloudName="demo">
 *     <CloudMediaImage publicId="products/shoe" width={600} height={400} options={{ crop: 'fill' }} alt="Shoe" />
 *     <UploadButton tokenEndpoint="/api/upload-token" onUploaded={(asset) => …} />
 *   </CloudMediaProvider>
 *
 * Nothing here needs (or accepts) the API secret: uploads use short-lived upload tokens minted by
 * your backend (`createUploadToken` / `createUploadTokenHandler`).
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ImgHTMLAttributes,
  type ReactNode,
  type VideoHTMLAttributes,
} from 'react';
import { buildUrl, DEFAULT_SRCSET_WIDTHS, withWidth, type UrlConfig, type UrlOptions } from './delivery.js';
import type { TransformationInput, TransformationOptions } from './transformation.js';
import { uploadWithToken } from './browser-upload.js';
import type { UploadFieldOptions, UploadProgress } from './fields.js';
import { CloudMediaError } from './errors.js';
import type { AssetDto, UploadTokenResponse } from './types.js';

// -------------------------------------------------------------------------------------------
// Provider
// -------------------------------------------------------------------------------------------

export interface CloudMediaContextValue {
  mediaUrl?: string;
  cloudName?: string;
  /** API origin, used for uploads when a token response has no `uploadUrl`. */
  apiUrl?: string;
  /** Default endpoint of YOUR backend that returns an upload token (see `createUploadTokenHandler`). */
  tokenEndpoint?: string;
}

const CloudMediaContext = createContext<CloudMediaContextValue>({});

export function CloudMediaProvider({ children, ...value }: CloudMediaContextValue & { children?: ReactNode }) {
  const memo = useMemo(() => value, [value.mediaUrl, value.cloudName, value.apiUrl, value.tokenEndpoint]); // eslint-disable-line react-hooks/exhaustive-deps
  return <CloudMediaContext.Provider value={memo}>{children}</CloudMediaContext.Provider>;
}

export function useCloudMediaConfig(overrides: Partial<CloudMediaContextValue> = {}): CloudMediaContextValue {
  const ctx = useContext(CloudMediaContext);
  return {
    mediaUrl: overrides.mediaUrl ?? ctx.mediaUrl,
    cloudName: overrides.cloudName ?? ctx.cloudName,
    apiUrl: overrides.apiUrl ?? ctx.apiUrl,
    tokenEndpoint: overrides.tokenEndpoint ?? ctx.tokenEndpoint,
  };
}

/** Memoised URL builder bound to the provider config. */
export function useCloudMediaUrl(overrides: Partial<CloudMediaContextValue> = {}) {
  const { mediaUrl, cloudName } = useCloudMediaConfig(overrides);
  return useCallback((publicId: string, options?: UrlOptions) => buildUrl({ mediaUrl, cloudName }, publicId, options), [mediaUrl, cloudName]);
}

// -------------------------------------------------------------------------------------------
// Images
// -------------------------------------------------------------------------------------------

export interface CloudMediaImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet' | 'width' | 'height'> {
  publicId: string;
  /** Transformation string, options object, or chain. */
  transformation?: TransformationInput;
  /** Alias of `transformation` for a single options object. */
  options?: TransformationOptions;
  /** Delivery format / extension (e.g. `webp`). Default: none (with `autoFormat`, `f_auto` negotiates). */
  format?: string;
  version?: number | string;
  /** Intrinsic display width in CSS px (also the `src` fallback width). */
  width?: number;
  height?: number;
  alt: string;
  /** `sizes` attribute. Default: `(max-width: {width}px) 100vw, {width}px` when width is set, else `100vw`. */
  sizes?: string;
  /** `true` (default) for the default widths, `false` to disable srcset, or explicit widths. */
  responsive?: boolean | readonly number[];
  /** Adds `q_auto,f_auto` when quality/format are not set (default true). */
  autoFormat?: boolean;
  mediaUrl?: string;
  cloudName?: string;
}

type Chain = Array<string | TransformationOptions>;

function toChain(t: TransformationInput | undefined): Chain {
  return t === undefined || t === null || t === '' ? [] : Array.isArray(t) ? [...t] : [t as string | TransformationOptions];
}

/** Puts `q_auto,f_auto` (unless set) into the last options step, appending one when the chain ends with a string. */
function withAuto(chain: Chain, enabled: boolean): Chain {
  if (!enabled) return chain;
  const last = chain[chain.length - 1];
  if (last && typeof last === 'object') {
    return [...chain.slice(0, -1), { ...last, quality: last.quality ?? 'auto', format: last.format ?? 'auto' }];
  }
  return [...chain, { quality: 'auto', format: 'auto' }];
}

/** Computes `src`, `srcSet` and `sizes` for an image (exported for tests and custom components). */
export function imageAttributes(config: UrlConfig, props: Pick<CloudMediaImageProps, 'publicId' | 'transformation' | 'options' | 'format' | 'version' | 'width' | 'sizes' | 'responsive' | 'autoFormat'>) {
  const base: UrlOptions = { format: props.format, version: props.version };
  const chain = toChain(props.transformation ?? props.options);
  const auto = props.autoFormat !== false;
  // Sized URL: width goes into the last options step (or a c_limit step), like srcset() / withWidth().
  const sized = (w: number): string => {
    const t = withWidth({ ...base, transformation: chain }, w).transformation;
    return buildUrl(config, props.publicId, { ...base, transformation: withAuto(toChain(t), auto) });
  };

  const responsive = props.responsive ?? true;
  const widths = Array.isArray(responsive) ? responsive : responsive ? DEFAULT_SRCSET_WIDTHS : [];
  const maxWidth = props.width ? Math.min(props.width * 2, 8192) : Infinity;
  const extra = props.width && widths.length ? [props.width, maxWidth] : [];
  const candidates = [...new Set([...widths.filter((w) => w <= maxWidth), ...extra].map((w) => Math.round(w)))].filter((w) => w > 0).sort((a, b) => a - b);
  const fallbackWidth = props.width ?? candidates[candidates.length - 1];
  const src = fallbackWidth ? sized(fallbackWidth) : buildUrl(config, props.publicId, { ...base, transformation: withAuto(chain, auto) });
  const srcSet = candidates.length ? candidates.map((w) => `${sized(w)} ${w}w`).join(', ') : undefined;
  const sizes = srcSet ? props.sizes ?? (props.width ? `(max-width: ${props.width}px) 100vw, ${props.width}px` : '100vw') : props.sizes;
  return { src, srcSet, sizes };
}

/** Responsive `<img>` with srcset. Lazy-loaded and async-decoded by default. */
export function CloudMediaImage(props: CloudMediaImageProps) {
  const { publicId, transformation, options, format, version, width, height, sizes, responsive, autoFormat, mediaUrl, cloudName, alt, loading, decoding, ...rest } = props;
  const config = useCloudMediaConfig({ mediaUrl, cloudName });
  const attrs = imageAttributes(config, { publicId, transformation, options, format, version, width, sizes, responsive, autoFormat });
  return <img {...rest} src={attrs.src} srcSet={attrs.srcSet} sizes={attrs.sizes} width={width} height={height} alt={alt} loading={loading ?? 'lazy'} decoding={decoding ?? 'async'} />;
}

// -------------------------------------------------------------------------------------------
// Video
// -------------------------------------------------------------------------------------------

export interface CloudMediaVideoProps extends Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src' | 'poster'> {
  publicId: string;
  transformation?: TransformationInput;
  /** Progressive source format (default `mp4`). */
  format?: string;
  /** Add the HLS master playlist (`.m3u8`) as the first source (native on Safari/iOS; use hls.js elsewhere). */
  hls?: boolean;
  /** Poster: `true`/omitted → frame at 0 s (`so_0,f_jpg`), a transformation for a custom frame, a URL string, or `false`. */
  poster?: boolean | string | TransformationOptions;
  version?: number | string;
  mediaUrl?: string;
  cloudName?: string;
}

export function videoSources(config: UrlConfig, props: Pick<CloudMediaVideoProps, 'publicId' | 'transformation' | 'format' | 'hls' | 'poster' | 'version'>) {
  const format = props.format ?? 'mp4';
  const sources: Array<{ src: string; type: string }> = [];
  if (props.hls) sources.push({ src: buildUrl(config, props.publicId, { category: 'video', format: 'm3u8', version: props.version }), type: 'application/vnd.apple.mpegurl' });
  sources.push({ src: buildUrl(config, props.publicId, { category: 'video', transformation: props.transformation, format, version: props.version }), type: `video/${format === 'mov' ? 'quicktime' : format}` });
  let poster: string | undefined;
  if (typeof props.poster === 'string') poster = props.poster;
  else if (props.poster !== false) {
    const frame: TransformationOptions = typeof props.poster === 'object' ? { startOffset: 0, ...props.poster } : { startOffset: 0 };
    poster = buildUrl(config, props.publicId, { category: 'video', transformation: { ...frame, format: frame.format ?? 'jpg' }, format: frame.format ?? 'jpg', version: props.version });
  }
  return { sources, poster };
}

export function CloudMediaVideo(props: CloudMediaVideoProps) {
  const { publicId, transformation, format, hls, poster, version, mediaUrl, cloudName, children, controls, preload, ...rest } = props;
  const config = useCloudMediaConfig({ mediaUrl, cloudName });
  const { sources, poster: posterUrl } = videoSources(config, { publicId, transformation, format, hls, poster, version });
  return (
    <video {...rest} poster={posterUrl} controls={controls ?? true} preload={preload ?? 'metadata'}>
      {sources.map((s) => (
        <source key={s.src} src={s.src} type={s.type} />
      ))}
      {children}
    </video>
  );
}

// -------------------------------------------------------------------------------------------
// Uploads
// -------------------------------------------------------------------------------------------

export interface UseUploadOptions {
  /** POST endpoint on YOUR backend returning `{ token, uploadUrl?, header?, expiresAt }`. Receives `{ filename, size, type }` JSON. */
  tokenEndpoint?: string;
  /** Custom token fetcher (overrides tokenEndpoint), e.g. to add auth headers. */
  getToken?: (file: File) => Promise<UploadTokenResponse | string>;
  /** Extra fetch options for the tokenEndpoint request (headers, `credentials: 'include'` for cross-origin cookies…). */
  tokenRequestInit?: RequestInit;
  /** Fallback API origin when the token response has no uploadUrl. */
  apiUrl?: string;
  /** Default upload fields (folder, tags, …) — still constrained by the token. */
  fields?: UploadFieldOptions;
  onProgress?: (progress: UploadProgress, file: File) => void;
  onSuccess?: (asset: AssetDto, file: File) => void;
  onError?: (error: CloudMediaError, file: File) => void;
}

export type UploadStatus = 'idle' | 'uploading' | 'success' | 'error';

export interface UseUploadResult {
  upload: (file: File, fields?: UploadFieldOptions) => Promise<AssetDto>;
  status: UploadStatus;
  /** 0..1 */
  progress: number;
  asset: AssetDto | null;
  error: CloudMediaError | null;
  abort: () => void;
  reset: () => void;
}

async function fetchToken(endpoint: string, file: File, init: RequestInit = {}): Promise<UploadTokenResponse> {
  const res = await fetch(endpoint, {
    credentials: 'same-origin',
    ...init,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) },
    body: JSON.stringify({ filename: file.name, size: file.size, type: file.type }),
  });
  const text = await res.text();
  if (!res.ok) throw new CloudMediaError(`Upload token request failed (${res.status}): ${text.slice(0, 200)}`, { statusCode: res.status });
  return JSON.parse(text) as UploadTokenResponse;
}

/** Upload hook: fetches a token from your backend, then uploads with XHR progress. */
export function useUpload(options: UseUploadOptions = {}): UseUploadResult {
  const config = useCloudMediaConfig({ apiUrl: options.apiUrl, tokenEndpoint: options.tokenEndpoint });
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [asset, setAsset] = useState<AssetDto | null>(null);
  const [error, setError] = useState<CloudMediaError | null>(null);
  const controller = useRef<AbortController | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  useEffect(() => () => controller.current?.abort(), []);

  const upload = useCallback(
    async (file: File, fields?: UploadFieldOptions) => {
      const opts = optionsRef.current;
      controller.current?.abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      setStatus('uploading');
      setProgress(0);
      setError(null);
      setAsset(null);
      try {
        const endpoint = config.tokenEndpoint;
        if (!opts.getToken && !endpoint) throw new CloudMediaError('useUpload needs tokenEndpoint or getToken');
        const token = opts.getToken ? await opts.getToken(file) : await fetchToken(endpoint as string, file, opts.tokenRequestInit);
        const result = await uploadWithToken(file, {
          token,
          apiUrl: config.apiUrl,
          fields: { ...opts.fields, ...fields },
          signal: ctrl.signal,
          onProgress: (p) => {
            setProgress(p.ratio);
            opts.onProgress?.(p, file);
          },
        });
        setAsset(result);
        setStatus('success');
        opts.onSuccess?.(result, file);
        return result;
      } catch (err) {
        const e = err instanceof CloudMediaError ? err : new CloudMediaError((err as Error)?.message ?? String(err), { cause: err });
        setError(e);
        setStatus('error');
        opts.onError?.(e, file);
        throw e;
      }
    },
    [config.tokenEndpoint, config.apiUrl],
  );

  const abort = useCallback(() => controller.current?.abort(), []);
  const reset = useCallback(() => {
    controller.current?.abort();
    setStatus('idle');
    setProgress(0);
    setAsset(null);
    setError(null);
  }, []);

  return { upload, status, progress, asset, error, abort, reset };
}

export interface UploadButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onError' | 'onProgress'>, UseUploadOptions {
  /** `accept` attribute of the hidden file input, e.g. `image/*`. */
  accept?: string;
  multiple?: boolean;
  onUploaded?: (asset: AssetDto, file: File) => void;
  /** Rendered while uploading; receives progress 0..1. */
  renderProgress?: (progress: number) => ReactNode;
}

/** Button that opens a file picker and uploads the chosen file(s) with a backend-issued token. */
export function UploadButton(props: UploadButtonProps) {
  const { tokenEndpoint, getToken, tokenRequestInit, apiUrl, fields, onProgress, onSuccess, onError, accept, multiple, onUploaded, renderProgress, children, disabled, ...buttonProps } = props;
  const input = useRef<HTMLInputElement>(null);
  const { upload, status, progress } = useUpload({ tokenEndpoint, getToken, tokenRequestInit, apiUrl, fields, onProgress, onSuccess, onError });
  const busy = status === 'uploading';
  const onChange = async (event: { currentTarget: HTMLInputElement }) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    for (const file of files) {
      try {
        const asset = await upload(file);
        onUploaded?.(asset, file);
      } catch {
        /* reported through onError / status */
      }
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={onChange} data-cloudmedia-upload-input="" />
      <button type="button" {...buttonProps} disabled={disabled || busy} aria-busy={busy || undefined} onClick={() => input.current?.click()}>
        {busy ? (renderProgress ? renderProgress(progress) : `Uploading… ${Math.round(progress * 100)}%`) : (children ?? 'Upload')}
      </button>
    </>
  );
}

export type { UploadFieldOptions, UploadProgress } from './fields.js';
export type { UrlOptions, TransformationInput, TransformationOptions };
