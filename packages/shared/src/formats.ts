/**
 * Registry of supported file formats. The server decides the format from the file's content
 * (magic bytes / structural validation); the extension is only used as a hint for text formats.
 */

export type AssetCategory = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'ARCHIVE';

export interface FormatInfo {
  /** Canonical format id, also the canonical file extension. */
  format: string;
  category: AssetCategory;
  /** Canonical MIME type used when serving the file. */
  mime: string;
  /** Extensions that may carry this format (lower case, without dot). */
  extensions: string[];
  /** MIME types reported by content sniffing that map to this format. */
  detectedAs: string[];
  /** Formats with active content that must never render inline on a shared origin. */
  activeContent?: boolean;
  /** Safe to display inline in a browser from the media origin. */
  inline?: boolean;
}

export const FORMATS: readonly FormatInfo[] = [
  // Images
  { format: 'jpg', category: 'IMAGE', mime: 'image/jpeg', extensions: ['jpg', 'jpeg', 'jpe', 'jfif'], detectedAs: ['image/jpeg'], inline: true },
  { format: 'png', category: 'IMAGE', mime: 'image/png', extensions: ['png'], detectedAs: ['image/png', 'image/apng'], inline: true },
  { format: 'webp', category: 'IMAGE', mime: 'image/webp', extensions: ['webp'], detectedAs: ['image/webp'], inline: true },
  { format: 'avif', category: 'IMAGE', mime: 'image/avif', extensions: ['avif'], detectedAs: ['image/avif'], inline: true },
  { format: 'gif', category: 'IMAGE', mime: 'image/gif', extensions: ['gif'], detectedAs: ['image/gif'], inline: true },
  { format: 'bmp', category: 'IMAGE', mime: 'image/bmp', extensions: ['bmp', 'dib'], detectedAs: ['image/bmp', 'image/x-ms-bmp'], inline: true },
  { format: 'tiff', category: 'IMAGE', mime: 'image/tiff', extensions: ['tiff', 'tif'], detectedAs: ['image/tiff'], inline: true },
  { format: 'heic', category: 'IMAGE', mime: 'image/heic', extensions: ['heic', 'heif'], detectedAs: ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'] },
  { format: 'svg', category: 'IMAGE', mime: 'image/svg+xml', extensions: ['svg'], detectedAs: ['image/svg+xml'], activeContent: true, inline: true },
  // Videos
  { format: 'mp4', category: 'VIDEO', mime: 'video/mp4', extensions: ['mp4', 'm4v'], detectedAs: ['video/mp4', 'video/x-m4v'], inline: true },
  { format: 'mov', category: 'VIDEO', mime: 'video/quicktime', extensions: ['mov', 'qt'], detectedAs: ['video/quicktime'], inline: true },
  { format: 'avi', category: 'VIDEO', mime: 'video/x-msvideo', extensions: ['avi'], detectedAs: ['video/vnd.avi', 'video/x-msvideo', 'video/avi'] },
  { format: 'mkv', category: 'VIDEO', mime: 'video/x-matroska', extensions: ['mkv'], detectedAs: ['video/x-matroska', 'video/matroska'] },
  { format: 'webm', category: 'VIDEO', mime: 'video/webm', extensions: ['webm'], detectedAs: ['video/webm'], inline: true },
  { format: 'mpeg', category: 'VIDEO', mime: 'video/mpeg', extensions: ['mpeg', 'mpg', 'mpe'], detectedAs: ['video/mpeg', 'video/MP2P', 'video/mp2p', 'video/MP1S', 'video/mp1s', 'video/MP2T', 'video/mp2t'] },
  // Audio
  { format: 'mp3', category: 'AUDIO', mime: 'audio/mpeg', extensions: ['mp3'], detectedAs: ['audio/mpeg', 'audio/mp3'], inline: true },
  { format: 'wav', category: 'AUDIO', mime: 'audio/wav', extensions: ['wav', 'wave'], detectedAs: ['audio/wav', 'audio/vnd.wave', 'audio/x-wav', 'audio/wave'], inline: true },
  { format: 'aac', category: 'AUDIO', mime: 'audio/aac', extensions: ['aac'], detectedAs: ['audio/aac', 'audio/x-aac'], inline: true },
  { format: 'flac', category: 'AUDIO', mime: 'audio/flac', extensions: ['flac'], detectedAs: ['audio/flac', 'audio/x-flac'], inline: true },
  { format: 'ogg', category: 'AUDIO', mime: 'audio/ogg', extensions: ['ogg', 'oga', 'opus'], detectedAs: ['audio/ogg', 'audio/opus', 'application/ogg'], inline: true },
  { format: 'm4a', category: 'AUDIO', mime: 'audio/mp4', extensions: ['m4a'], detectedAs: ['audio/x-m4a', 'audio/mp4', 'audio/m4a'], inline: true },
  // Documents
  { format: 'pdf', category: 'DOCUMENT', mime: 'application/pdf', extensions: ['pdf'], detectedAs: ['application/pdf'], inline: true },
  { format: 'doc', category: 'DOCUMENT', mime: 'application/msword', extensions: ['doc'], detectedAs: ['application/x-cfb', 'application/msword'] },
  { format: 'docx', category: 'DOCUMENT', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['docx'], detectedAs: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'] },
  { format: 'xls', category: 'DOCUMENT', mime: 'application/vnd.ms-excel', extensions: ['xls'], detectedAs: ['application/x-cfb', 'application/vnd.ms-excel'] },
  { format: 'xlsx', category: 'DOCUMENT', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['xlsx'], detectedAs: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] },
  { format: 'ppt', category: 'DOCUMENT', mime: 'application/vnd.ms-powerpoint', extensions: ['ppt'], detectedAs: ['application/x-cfb', 'application/vnd.ms-powerpoint'] },
  { format: 'pptx', category: 'DOCUMENT', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extensions: ['pptx'], detectedAs: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'] },
  { format: 'csv', category: 'DOCUMENT', mime: 'text/csv', extensions: ['csv'], detectedAs: ['text/csv'], inline: true },
  { format: 'txt', category: 'DOCUMENT', mime: 'text/plain', extensions: ['txt', 'text', 'log', 'md'], detectedAs: ['text/plain'], inline: true },
  { format: 'json', category: 'DOCUMENT', mime: 'application/json', extensions: ['json'], detectedAs: ['application/json'], inline: true },
  // Archives (stored and delivered as attachments, never extracted server-side)
  { format: 'zip', category: 'ARCHIVE', mime: 'application/zip', extensions: ['zip'], detectedAs: ['application/zip'] },
  { format: 'rar', category: 'ARCHIVE', mime: 'application/vnd.rar', extensions: ['rar'], detectedAs: ['application/x-rar-compressed', 'application/vnd.rar'] },
  { format: 'tar', category: 'ARCHIVE', mime: 'application/x-tar', extensions: ['tar'], detectedAs: ['application/x-tar'] },
  { format: 'gz', category: 'ARCHIVE', mime: 'application/gzip', extensions: ['gz', 'gzip', 'tgz'], detectedAs: ['application/gzip', 'application/x-gzip'] },
  { format: '7z', category: 'ARCHIVE', mime: 'application/x-7z-compressed', extensions: ['7z'], detectedAs: ['application/x-7z-compressed'] },
];

const byFormat = new Map(FORMATS.map((f) => [f.format, f]));
const byExtension = new Map<string, FormatInfo>();
for (const f of FORMATS) for (const ext of f.extensions) byExtension.set(ext, f);

export function formatInfo(format: string): FormatInfo | undefined {
  return byFormat.get(format.toLowerCase());
}

export function formatForExtension(extension: string): FormatInfo | undefined {
  return byExtension.get(extension.toLowerCase().replace(/^\./, ''));
}

/** All extensions accepted by the platform, for upload pickers and validation messages. */
export const SUPPORTED_EXTENSIONS: readonly string[] = FORMATS.flatMap((f) => f.extensions);

/** Lower-case extension of a filename without the dot, or '' when absent. */
export function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Resolves the canonical format for a sniffed MIME type, using the extension to
 * disambiguate containers shared by several formats (e.g. legacy Office CFB files).
 */
export function resolveDetectedFormat(detectedMime: string, extension: string): FormatInfo | undefined {
  const candidates = FORMATS.filter((f) => f.detectedAs.includes(detectedMime));
  if (candidates.length === 0) return undefined;
  const byExt = candidates.find((f) => f.extensions.includes(extension));
  if (byExt) return byExt;
  // An MP4 container holding only audio is commonly named .m4a; anything else picks the first.
  return candidates.length === 1 ? candidates[0] : undefined;
}

export const CATEGORY_LABELS: Record<AssetCategory, string> = {
  IMAGE: 'Images',
  VIDEO: 'Videos',
  AUDIO: 'Audio',
  DOCUMENT: 'Documents',
  ARCHIVE: 'Archives',
};

/** URL path segment for each category in delivery URLs. */
export const CATEGORY_URL_SEGMENT: Record<AssetCategory, string> = {
  IMAGE: 'images',
  VIDEO: 'videos',
  AUDIO: 'audio',
  DOCUMENT: 'documents',
  ARCHIVE: 'files',
};

export const URL_SEGMENT_CATEGORY: Record<string, AssetCategory> = Object.fromEntries(
  Object.entries(CATEGORY_URL_SEGMENT).map(([category, segment]) => [segment, category as AssetCategory]),
);

/** Output formats the image engine can encode. */
export const IMAGE_OUTPUT_FORMATS = ['jpg', 'png', 'webp', 'avif', 'gif', 'tiff'] as const;
export type ImageOutputFormat = (typeof IMAGE_OUTPUT_FORMATS)[number];

export const VIDEO_OUTPUT_FORMATS = ['mp4', 'webm', 'mov'] as const;
export const AUDIO_OUTPUT_FORMATS = ['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac'] as const;

export function mimeForOutput(format: string): string {
  if (format === 'jpg' || format === 'jpeg') return 'image/jpeg';
  return formatInfo(format)?.mime ?? 'application/octet-stream';
}

export function formatBytes(bytes: number, fractionDigits = 1): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(fractionDigits)} ${units[unit]}`;
}
