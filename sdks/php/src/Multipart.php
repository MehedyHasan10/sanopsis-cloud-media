<?php

declare(strict_types=1);

namespace CloudMedia;

use CloudMedia\Exception\CloudMediaException;
use CloudMedia\Http\BodyStreamInterface;

/**
 * multipart/form-data body built in the order parts are added (the SDK adds fields first and the
 * file part(s) last, as the upload endpoint requires).
 *
 * The body is streamed: files are read in ranges while the request is sent, so their size does
 * not matter. toString() materialises the whole body (tests, small payloads).
 *
 *   --<boundary>\r\n
 *   Content-Disposition: form-data; name="folder"\r\n
 *   \r\n
 *   products\r\n
 *   --<boundary>\r\n
 *   Content-Disposition: form-data; name="file"; filename="shoe.jpg"\r\n
 *   Content-Type: image/jpeg\r\n
 *   \r\n
 *   <bytes>\r\n
 *   --<boundary>--\r\n
 */
final class Multipart implements BodyStreamInterface
{
    private readonly string $boundary;

    /** @var list<array{name: string, value: string}|array{name: string, file: UploadFile}> */
    private array $parts = [];

    /** @var list<string|UploadFile>|null */
    private ?array $segments = null;

    private int $segmentIndex = 0;

    private int $segmentOffset = 0;

    public function __construct(?string $boundary = null)
    {
        $boundary ??= '----CloudMediaFormBoundary' . bin2hex(random_bytes(16));
        if (preg_match('/^[0-9A-Za-z\'()+_,.\/:=?-]{1,70}$/D', $boundary) !== 1) {
            throw new CloudMediaException('Invalid multipart boundary');
        }
        $this->boundary = $boundary;
    }

    public function addField(string $name, string $value): self
    {
        $this->parts[] = ['name' => $name, 'value' => $value];
        $this->segments = null;

        return $this;
    }

    public function addFile(string $name, UploadFile $file): self
    {
        $this->parts[] = ['name' => $name, 'file' => $file];
        $this->segments = null;

        return $this;
    }

    public function getBoundary(): string
    {
        return $this->boundary;
    }

    /** Value of the Content-Type header: "multipart/form-data; boundary=...". */
    public function getContentType(): string
    {
        return 'multipart/form-data; boundary=' . $this->boundary;
    }

    /**
     * Parts in order (field values or UploadFile objects).
     *
     * @return list<array{name: string, value: string}|array{name: string, file: UploadFile}>
     */
    public function getParts(): array
    {
        return $this->parts;
    }

    public function getSize(): int
    {
        $size = 0;
        foreach ($this->segments() as $segment) {
            $size += \is_string($segment) ? \strlen($segment) : $segment->getSize();
        }

        return $size;
    }

    public function read(int $length): string
    {
        $segments = $this->segments();
        $out = '';
        $count = \count($segments);
        while (\strlen($out) < $length && $this->segmentIndex < $count) {
            $segment = $segments[$this->segmentIndex];
            $need = $length - \strlen($out);
            if (\is_string($segment)) {
                $segmentSize = \strlen($segment);
                $chunk = substr($segment, $this->segmentOffset, $need);
            } else {
                $segmentSize = $segment->getSize();
                $chunk = $segment->readRange($this->segmentOffset, $need);
                if ($chunk === '' && $this->segmentOffset < $segmentSize) {
                    throw new CloudMediaException(sprintf('Unexpected end of file while reading "%s" (was it modified during the upload?)', $segment->getFilename()));
                }
            }
            $this->segmentOffset += \strlen($chunk);
            $out .= $chunk;
            if ($this->segmentOffset >= $segmentSize) {
                ++$this->segmentIndex;
                $this->segmentOffset = 0;
            }
        }

        return $out;
    }

    public function rewind(): bool
    {
        $this->segmentIndex = 0;
        $this->segmentOffset = 0;

        return true;
    }

    /** The complete body as a string (loads every file into memory). */
    public function toString(): string
    {
        $this->rewind();
        $out = '';
        while (($chunk = $this->read(1048576)) !== '') {
            $out .= $chunk;
        }
        $this->rewind();

        return $out;
    }

    /** @return list<string|UploadFile> */
    private function segments(): array
    {
        if ($this->segments !== null) {
            return $this->segments;
        }
        $segments = [];
        foreach ($this->parts as $part) {
            $disposition = 'Content-Disposition: form-data; name="' . self::escape($part['name']) . '"';
            if (isset($part['file'])) {
                $file = $part['file'];
                $segments[] = '--' . $this->boundary . "\r\n"
                    . $disposition . '; filename="' . self::escape($file->getFilename()) . "\"\r\n"
                    . 'Content-Type: ' . $file->getContentType() . "\r\n\r\n";
                $segments[] = $file;
                $segments[] = "\r\n";
            } else {
                $segments[] = '--' . $this->boundary . "\r\n" . $disposition . "\r\n\r\n" . $part['value'] . "\r\n";
            }
        }
        $segments[] = '--' . $this->boundary . "--\r\n";
        $this->segments = $segments;
        $this->segmentIndex = 0;
        $this->segmentOffset = 0;

        return $segments;
    }

    /** Escapes a name / filename the way browsers do (UTF-8 kept as is). */
    private static function escape(string $value): string
    {
        return str_replace(["\r", "\n", '"'], ['%0D', '%0A', '%22'], $value);
    }
}
