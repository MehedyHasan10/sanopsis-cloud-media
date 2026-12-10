<?php

declare(strict_types=1);

namespace CloudMedia\Tests\Support;

/** Minimal multipart/form-data parser for request-shape assertions. */
final class MultipartParser
{
    /**
     * @return list<array{name: string, filename: ?string, contentType: ?string, content: string}>
     */
    public static function parse(string $body, string $contentType): array
    {
        if (preg_match('/boundary=([^;]+)$/', $contentType, $m) !== 1) {
            throw new \InvalidArgumentException('No boundary in ' . $contentType);
        }
        $boundary = trim($m[1], '"');
        $closing = '--' . $boundary . "--\r\n";
        if (!str_ends_with($body, $closing)) {
            throw new \InvalidArgumentException('Body does not end with the closing boundary');
        }
        $segments = explode('--' . $boundary . "\r\n", substr($body, 0, -\strlen($closing)));
        if (array_shift($segments) !== '') {
            throw new \InvalidArgumentException('Unexpected preamble before the first boundary');
        }
        $parts = [];
        foreach ($segments as $segment) {
            if (!str_ends_with($segment, "\r\n")) {
                throw new \InvalidArgumentException('Part does not end with CRLF');
            }
            $segment = substr($segment, 0, -2);
            [$head, $content] = explode("\r\n\r\n", $segment, 2);
            $name = null;
            $filename = null;
            $type = null;
            foreach (explode("\r\n", $head) as $line) {
                if (stripos($line, 'Content-Disposition:') === 0) {
                    if (preg_match('/; name="([^"]*)"/', $line, $n) === 1) {
                        $name = $n[1];
                    }
                    if (preg_match('/; filename="([^"]*)"/', $line, $f) === 1) {
                        $filename = $f[1];
                    }
                } elseif (stripos($line, 'Content-Type:') === 0) {
                    $type = trim(substr($line, \strlen('Content-Type:')));
                }
            }
            if ($name === null) {
                throw new \InvalidArgumentException('Part without a name');
            }
            $parts[] = ['name' => $name, 'filename' => $filename, 'contentType' => $type, 'content' => $content];
        }

        return $parts;
    }

    /**
     * Field parts (without a filename) as name => value.
     *
     * @param list<array{name: string, filename: ?string, contentType: ?string, content: string}> $parts
     *
     * @return array<string, string>
     */
    public static function fields(array $parts): array
    {
        $out = [];
        foreach ($parts as $part) {
            if ($part['filename'] === null) {
                $out[$part['name']] = $part['content'];
            }
        }

        return $out;
    }
}
