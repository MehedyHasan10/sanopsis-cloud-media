<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\CloudMediaException;

/**
 * A file to upload: a local path, an in-memory string of bytes, or a PHP stream resource.
 *
 *   UploadFile::fromPath('/tmp/photo.jpg');                 // streamed from disk, never fully loaded
 *   UploadFile::fromString($bytes, 'photo.jpg');            // bytes already in memory
 *   UploadFile::fromStream(fopen('php://stdin', 'rb'), 'clip.mp4');
 *
 * upload() also accepts a plain path string, an SplFileInfo or a stream resource directly.
 * Content is read in ranges (fopen/fseek/fread), so resumable uploads never hold more than one
 * part in memory. Non-seekable streams are first spooled to a php://temp stream (disk-backed).
 */
final class UploadFile
{
    private const KIND_PATH = 'path';
    private const KIND_BYTES = 'bytes';
    private const KIND_STREAM = 'stream';

    private const MIME_TYPES = [
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'avif' => 'image/avif',
        'gif' => 'image/gif', 'bmp' => 'image/bmp', 'tif' => 'image/tiff', 'tiff' => 'image/tiff', 'heic' => 'image/heic',
        'heif' => 'image/heic', 'svg' => 'image/svg+xml', 'mp4' => 'video/mp4', 'm4v' => 'video/mp4', 'mov' => 'video/quicktime',
        'avi' => 'video/x-msvideo', 'mkv' => 'video/x-matroska', 'webm' => 'video/webm', 'mpeg' => 'video/mpeg', 'mpg' => 'video/mpeg',
        'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'aac' => 'audio/aac', 'flac' => 'audio/flac', 'ogg' => 'audio/ogg',
        'opus' => 'audio/ogg', 'm4a' => 'audio/mp4', 'pdf' => 'application/pdf', 'doc' => 'application/msword',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'xls' => 'application/vnd.ms-excel',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'ppt' => 'application/vnd.ms-powerpoint',
        'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'csv' => 'text/csv',
        'txt' => 'text/plain', 'md' => 'text/plain', 'json' => 'application/json', 'zip' => 'application/zip',
        'rar' => 'application/vnd.rar', 'tar' => 'application/x-tar', 'gz' => 'application/gzip', 'tgz' => 'application/gzip',
        '7z' => 'application/x-7z-compressed',
    ];

    /** @var resource|null Handle opened by this object for a path (closed on destruct). */
    private $ownHandle = null;

    /**
     * @param resource|null $stream
     */
    private function __construct(
        private readonly string $kind,
        private readonly string $filename,
        private readonly string $contentType,
        private readonly int $size,
        private readonly ?string $path = null,
        private readonly ?string $bytes = null,
        private $stream = null,
        private readonly int $offset = 0,
    ) {
        if (preg_match('/[\r\n]/', $filename . $contentType) === 1) {
            throw new CloudMediaException('filename and contentType must not contain line breaks');
        }
    }

    public function __destruct()
    {
        $this->close();
    }

    public function __clone()
    {
        // A clone must open its own handle.
        $this->ownHandle = null;
    }

    /**
     * A local file, streamed from disk.
     *
     * @throws CloudMediaException when the file is missing or unreadable
     */
    public static function fromPath(string $path, ?string $filename = null, ?string $contentType = null): self
    {
        if (!is_file($path) || !is_readable($path)) {
            throw new CloudMediaException(sprintf('Cannot read file "%s" (to upload raw bytes use UploadFile::fromString())', $path));
        }
        clearstatcache(true, $path);
        $size = filesize($path);
        if ($size === false) {
            throw new CloudMediaException(sprintf('Cannot determine the size of "%s"', $path));
        }
        $name = $filename ?? Util::basename($path);

        return new self(self::KIND_PATH, $name, $contentType ?? self::guessMimeType($name), $size, path: $path);
    }

    /** Bytes already in memory. */
    public static function fromString(string $contents, string $filename = 'file', ?string $contentType = null): self
    {
        return new self(self::KIND_BYTES, $filename, $contentType ?? self::guessMimeType($filename), \strlen($contents), bytes: $contents);
    }

    /**
     * A readable stream resource. Content is read from the current position. Non-seekable streams
     * (pipes, sockets) are first copied to a disk-backed php://temp stream.
     *
     * @param resource $stream
     *
     * @throws CloudMediaException
     */
    public static function fromStream($stream, ?string $filename = null, ?string $contentType = null): self
    {
        if (!\is_resource($stream) || get_resource_type($stream) !== 'stream') {
            throw new CloudMediaException('fromStream() expects a stream resource');
        }
        $meta = stream_get_meta_data($stream);
        if ($filename === null && ($meta['wrapper_type'] ?? '') === 'plainfile' && isset($meta['uri'])) {
            $filename = Util::basename((string) $meta['uri']);
        }
        $filename ??= 'file';

        $start = $meta['seekable'] ? ftell($stream) : false;
        if ($start === false) {
            $temp = fopen('php://temp/maxmemory:8388608', 'w+b');
            if ($temp === false || stream_copy_to_stream($stream, $temp) === false) {
                throw new CloudMediaException('Could not buffer the upload stream');
            }
            $stream = $temp;
            $start = 0;
        }
        if (fseek($stream, 0, \SEEK_END) !== 0) {
            throw new CloudMediaException('Could not determine the size of the upload stream');
        }
        $end = ftell($stream);
        fseek($stream, $start);
        if ($end === false || $end < $start) {
            throw new CloudMediaException('Could not determine the size of the upload stream');
        }

        return new self(self::KIND_STREAM, $filename, $contentType ?? self::guessMimeType($filename), $end - $start, stream: $stream, offset: $start);
    }

    /**
     * Normalises anything upload() accepts: UploadFile, SplFileInfo, a path string or a stream resource.
     *
     * @throws CloudMediaException
     */
    public static function from(mixed $input, ?string $filename = null, ?string $contentType = null): self
    {
        if ($input instanceof self) {
            $file = $input;
            if ($filename !== null || $contentType !== null) {
                $file = $file->with($filename, $contentType);
            }

            return $file;
        }
        if ($input instanceof \SplFileInfo) {
            return self::fromPath($input->getPathname(), $filename, $contentType);
        }
        if (\is_string($input)) {
            return self::fromPath($input, $filename, $contentType);
        }
        if (\is_resource($input)) {
            return self::fromStream($input, $filename, $contentType);
        }
        throw new CloudMediaException(sprintf(
            'Unsupported upload input of type %s: pass a file path, an SplFileInfo, a stream resource or an UploadFile (UploadFile::fromString() for bytes)',
            get_debug_type($input),
        ));
    }

    /** Copy with another filename and/or content type. */
    public function with(?string $filename = null, ?string $contentType = null): self
    {
        $name = $filename ?? $this->filename;
        $type = $contentType ?? ($filename !== null ? self::guessMimeType($filename) : $this->contentType);

        return new self($this->kind, $name, $type, $this->size, $this->path, $this->bytes, $this->stream, $this->offset);
    }

    public function getFilename(): string
    {
        return $this->filename;
    }

    public function getContentType(): string
    {
        return $this->contentType;
    }

    public function getSize(): int
    {
        return $this->size;
    }

    /** Local path, when created from a path. */
    public function getPath(): ?string
    {
        return $this->path;
    }

    /**
     * Reads up to $length bytes starting at $offset (relative to the start of the file content).
     *
     * @throws CloudMediaException on I/O errors
     */
    public function readRange(int $offset, int $length): string
    {
        if ($offset < 0 || $offset >= $this->size || $length <= 0) {
            return '';
        }
        $length = min($length, $this->size - $offset);
        if ($this->kind === self::KIND_BYTES) {
            return substr((string) $this->bytes, $offset, $length);
        }
        $handle = $this->handle();
        if (fseek($handle, $this->offset + $offset) !== 0) {
            throw new CloudMediaException(sprintf('Could not seek in "%s"', $this->filename));
        }
        $out = '';
        while (\strlen($out) < $length) {
            $chunk = fread($handle, $length - \strlen($out));
            if ($chunk === false) {
                throw new CloudMediaException(sprintf('Could not read "%s"', $this->filename));
            }
            if ($chunk === '') {
                break;
            }
            $out .= $chunk;
        }

        return $out;
    }

    /** Lowercase hex SHA-256 of the whole content (read in 8 MiB chunks). */
    public function sha256(): string
    {
        $context = hash_init('sha256');
        $chunk = 8 * 1024 * 1024;
        for ($offset = 0; $offset < $this->size; $offset += $chunk) {
            hash_update($context, $this->readRange($offset, $chunk));
        }

        return hash_final($context);
    }

    /** Closes the file handle this object opened (streams passed in by the caller are left open). */
    public function close(): void
    {
        if (\is_resource($this->ownHandle)) {
            fclose($this->ownHandle);
        }
        $this->ownHandle = null;
    }

    /** MIME type from the file extension (application/octet-stream when unknown). */
    public static function guessMimeType(string $filename): string
    {
        $dot = strrpos($filename, '.');
        $extension = $dot !== false && $dot > 0 ? strtolower(substr($filename, $dot + 1)) : '';

        return self::MIME_TYPES[$extension] ?? 'application/octet-stream';
    }

    /** @return resource */
    private function handle()
    {
        if ($this->kind === self::KIND_STREAM) {
            if (!\is_resource($this->stream)) {
                throw new CloudMediaException(sprintf('The stream of "%s" has been closed', $this->filename));
            }

            return $this->stream;
        }
        if (!\is_resource($this->ownHandle)) {
            $handle = @fopen((string) $this->path, 'rb');
            if ($handle === false) {
                throw new CloudMediaException(sprintf('Cannot open file "%s"', (string) $this->path));
            }
            $this->ownHandle = $handle;
        }

        return $this->ownHandle;
    }
}
