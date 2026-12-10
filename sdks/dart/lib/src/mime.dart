/// Content-type guessing from file extensions (same table as the JS SDK).
library;

const Map<String, String> _mimeByExtension = {
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'png': 'image/png',
  'webp': 'image/webp',
  'avif': 'image/avif',
  'gif': 'image/gif',
  'bmp': 'image/bmp',
  'tif': 'image/tiff',
  'tiff': 'image/tiff',
  'heic': 'image/heic',
  'heif': 'image/heic',
  'svg': 'image/svg+xml',
  'mp4': 'video/mp4',
  'm4v': 'video/mp4',
  'mov': 'video/quicktime',
  'avi': 'video/x-msvideo',
  'mkv': 'video/x-matroska',
  'webm': 'video/webm',
  'mpeg': 'video/mpeg',
  'mpg': 'video/mpeg',
  'mp3': 'audio/mpeg',
  'wav': 'audio/wav',
  'aac': 'audio/aac',
  'flac': 'audio/flac',
  'ogg': 'audio/ogg',
  'opus': 'audio/ogg',
  'm4a': 'audio/mp4',
  'pdf': 'application/pdf',
  'doc': 'application/msword',
  'docx':
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'xls': 'application/vnd.ms-excel',
  'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'ppt': 'application/vnd.ms-powerpoint',
  'pptx':
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'csv': 'text/csv',
  'txt': 'text/plain',
  'md': 'text/plain',
  'json': 'application/json',
  'zip': 'application/zip',
  'rar': 'application/vnd.rar',
  'tar': 'application/x-tar',
  'gz': 'application/gzip',
  'tgz': 'application/gzip',
  '7z': 'application/x-7z-compressed',
};

/// Guesses a content type from [filename]'s extension (default `application/octet-stream`).
String guessMimeType(String filename) {
  final dot = filename.lastIndexOf('.');
  final ext = dot > 0 ? filename.substring(dot + 1).toLowerCase() : '';
  return _mimeByExtension[ext] ?? 'application/octet-stream';
}

/// Last path segment of a `/` or `\` separated path (`'file'` when empty).
String basenameOf(String path) {
  final parts = path.split(RegExp(r'[\\/]'));
  final last = parts.isEmpty ? '' : parts.last;
  return last.isEmpty ? 'file' : last;
}
